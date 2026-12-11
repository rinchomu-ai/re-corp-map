/**
 * 建物ごとの区分（用途）を決める（2026-12-11）。コード表は src/domain/tenure.ts。
 * 小文字＝資料に書いてある、大文字＝建物名のブランド・言葉からの推定。
 * 優先順：資料の「分譲会社」→ UR・住宅供給公社 → 資料の用途（計画書の「主たる用途」・大規模小売店舗の届出・賃貸住宅）→ ブランド表（推定）→ 建物名の言葉（推定）
 * 公開の1ファイル 25MiB 上限のため、hints には足さず public/data/tenure.json に分ける。
 */
import { brandOf } from "./brands";
import type { TenureKind } from "../../src/domain/tenure";

export type TenureCode = TenureKind | Uppercase<TenureKind>;
interface HItem { company?: string; flags?: string[]; role?: string }
interface HBuilding { building_label?: string; lng: number | null; lat: number | null; items: unknown[] }

const PUBLIC_RENTAL = /都市再生機構|住宅供給公社|(?:^|[^a-zA-Z])UR都市|日本住宅公団|住宅公社/;

/** 計画書の「主たる用途 ○○」 */
const USE_WORD: [RegExp, TenureKind][] = [
  [/^事務所|オフィス/, "o"], [/^宿泊|^ホテル/, "h"], [/^医療|^病院/, "y"], [/^教育|^学校/, "g"], [/^物流/, "l"],
  [/^商業|^物販/, "m"], [/^工場/, "f"], [/^文化/, "r"],
];
/** 建物名の言葉（推定。先に合ったもの） */
const NAME_WORD: [RegExp, TenureKind][] = [
  [/サービス付き高齢者|サ高住|有料老人ホーム|高齢者住宅/, "k"],
  [/病院|クリニック|医院|医療センター|診療所/, "y"],
  [/小学校|中学校|高等学校|高校|大学|学園|幼稚園|専門学校|学院/, "g"],
  [/市役所|区役所|町役場|県庁|庁舎|警察署|消防署|裁判所|郵便局|合同庁舎|市民センター|公民館/, "p"],
  [/工場|製作所|製造所|プラント/, "f"],
  [/駅$|駅ビル|ターミナル|バスターミナル|空港/, "t"],
  [/神社|寺$|院$|教会|美術館|博物館|図書館|ホール$|劇場|会館/, "r"],
  [/スタジアム|球場|ドーム|体育館|アリーナ|プール|ゴルフ|スポーツ|ボウリング|カラオケ/, "a"],
  [/社宅|寮$|独身寮|社員寮|学生寮/, "d"],
  [/物流センター|ロジスティクス|倉庫|配送センター|流通センター/, "l"],
  [/ホテル|旅館|ホステル|inn$/i, "h"],
  [/ショッピング|モール|百貨店|アウトレット|スーパー|マーケット|プラザ$|ストア$/, "m"],
];

export function tenureOf(h: HBuilding): TenureCode | null {
  const items = h.items as HItem[];
  const text = items.flatMap((i) => i.flags ?? []).join("\n");
  if (/分譲会社/.test(text)) return "s";
  if (items.some((i) => PUBLIC_RENTAL.test(i.company ?? "") && (i.role === "owner" || i.role === "operator" || i.role === "developer" || i.role === "property_manager"))) return "c";
  if (/賃貸(?:マンション|住宅|共同住宅)/.test(text)) return "c";
  const use = /主たる用途 ?([^・（\s]+)/.exec(text)?.[1];
  if (use) for (const [re, k] of USE_WORD) if (re.test(use)) return k;
  if (/大規模小売店舗/.test(text)) return "m";
  if (/オフィスビル/.test(text)) return "o";
  const name = (h.building_label ?? "").normalize("NFKC").trim();
  const b = brandOf(name, h.lng ?? undefined, h.lat ?? undefined);
  if (b) {
    const k = ({ 分譲マンション: "S", 賃貸マンション: "C", オフィス: "O", 商業施設: "M", ホテル: "H", 物流施設: "L" } as const)[b.kind];
    if (k) return k;
  }
  for (const [re, k] of NAME_WORD) if (re.test(name)) return k.toUpperCase() as TenureCode;
  return null;
}

export function buildTenure(hints: Record<string, HBuilding>): Record<string, TenureCode> {
  const out: Record<string, TenureCode> = {};
  for (const [cid, h] of Object.entries(hints)) {
    const t = tenureOf(h);
    if (t) out[cid] = t;
  }
  return out;
}
