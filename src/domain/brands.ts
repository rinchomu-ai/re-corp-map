/**
 * マンション・オフィスビルのブランドの一覧（2026-12-03 ユーザー指示「REIT一覧みたいな感じでマンションブランドごとの運営、建物数等の一覧タブと、オフィスビルブランド一覧タブ」）
 *
 * - ブランドの決まり（名前の頭の言葉 → 会社）は scripts/lib/brands.ts・scripts/focus/name-brand-hints.mjs と同じ考え方。
 *   名前の先頭に付くブランドだけを使う（「新宿パークタワー」の取り違えなどを防ぐ）
 * - 「地図の建物」は、地図で会社の情報が出ている建物（参考情報の索引）のうち、建物名がブランドに合う数。全国の実数ではない
 * - 公式の実績・始まった年・管理会社などは data/curated/brand-profiles.json（公式サイト・IR・まとめ記事を調べた内容。出典つき）
 * - 分譲マンションの会社は「分譲時の開発会社（売主）」。今の所有者・管理会社ではない
 */
import { areaOf } from "./reitPortfolio";

export type BrandKind = "mansion" | "office";
export interface Brand {
  id: string;
  name: string;
  kind: BrandKind;
  /** 分譲・賃貸（マンション）、オフィス */
  type: "分譲" | "賃貸" | "オフィス";
  company: string;
  /** 会社のかかわり方 */
  role: "開発・分譲" | "運営" | "所有・運営";
  /** 建物名に合う決まり（NFKC にした名前で照合） */
  re: RegExp;
  /** 同名の別物件が多いものは範囲で絞る [西, 南, 東, 北] */
  area?: [number, number, number, number][];
}

const T23: [number, number, number, number] = [139.56, 35.52, 139.92, 35.82];
const SAPPORO: [number, number, number, number] = [141.2, 42.95, 141.5, 43.15];
// 先頭の「ザ・」「THE」は無視する
const P = String.raw`^(?:ザ[・･ ]?|THE ?)?`;
const r = (s: string) => new RegExp(P + s, "i");
const m = (id: string, name: string, type: "分譲" | "賃貸", company: string, re: RegExp, area?: Brand["area"]): Brand => ({ id, name, kind: "mansion", type, company, role: type === "分譲" ? "開発・分譲" : "運営", re, area });
const o = (id: string, name: string, company: string, re: RegExp, area?: Brand["area"]): Brand => ({ id, name, kind: "office", type: "オフィス", company, role: "所有・運営", re, area });

export const BRANDS: Brand[] = [
  // ---- 分譲マンション ----
  m("proud", "プラウド", "分譲", "野村不動産", r("(?:プラウド|proud)")),
  m("parkhouse", "ザ・パークハウス", "分譲", "三菱地所レジデンス", r("(?:パークハウス|parkhouse)")),
  m("mitsui-park", "パークホームズ・パークコート・パークタワー・パークシティ", "分譲", "三井不動産レジデンシャル", r("(?:パーク(?:コート|シティ|ホームズ|リュクス|ナード|マンション|タワー(?!ホテル))|park ?(?:court|city|homes|tower|mansion))")),
  m("sumitomo-city", "シティタワー・シティハウス・シティテラス", "分譲", "住友不動産", r("(?:シティ(?:タワー|ハウス|テラス)|ワールドシティタワーズ|city ?(?:tower|house|terrace)(?! hotel))")),
  m("brillia", "Brillia（ブリリア）", "分譲", "東京建物", r("(?:ブリリア|brillia)")),
  m("branz", "ブランズ", "分譲", "東急不動産", r("(?:ブランズ|branz)")),
  m("lions", "ライオンズ", "分譲", "大京", r("ライオンズ")),
  m("grandmaison", "グランドメゾン", "分譲", "積水ハウス", r("(?:グランドメゾン|grand ?maison)")),
  m("premist", "プレミスト", "分譲", "大和ハウス工業", r("(?:プレミスト|premist)")),
  m("crevia", "クレヴィア", "分譲", "JR東日本伊藤忠不動産開発（旧 伊藤忠都市開発）", r("(?:クレヴィア|crevia)")),
  m("livio", "リビオ", "分譲", "日鉄興和不動産", r("(?:グラン)?(?:リビオ|livio)")),
  m("geo", "ジオ", "分譲", "阪急阪神不動産", r("(?:ジオ|geo)(?=[ 　・･]|[一-龯]|グランデ|タワー|ガーデン|ステーション|$)")),
  m("sierra", "シエリア", "分譲", "関電不動産開発", r("(?:シエリア|sieria)")),
  m("obel", "オーベル", "分譲", "大成有楽不動産", r("オーベル(?!ジュ)")),
  m("laurel", "ローレル", "分譲", "近鉄不動産", r("ローレル(?:コート|タワー|スクエア|アイ)")),
  m("surpass", "サーパス", "分譲", "穴吹工務店", r("サーパス")),
  m("alpha", "アルファステイツ", "分譲", "あなぶき興産", r("アルファ(?:ステイツ|スマート|グランデ|レガロ)")),
  m("mjr", "MJR", "分譲", "九州旅客鉄道（JR九州）", /^MJR/i),
  m("lesjade", "レ・ジェイド", "分譲", "日本エスコン", r("(?:レ[・･ ]?ジェイド|les ?jade)")),
  m("clio", "クリオ", "分譲", "明和地所", r("クリオ(?=[一-龯]|コート|レジダンス|ラベルヴィ|ガーデン|タワー|[ ・･]|$)")),
  m("esreed", "エスリード", "分譲", "日本エスリード", r("エスリード")),
  m("dianacourt", "ディアナコート", "分譲", "モリモト", r("ディアナコート")),
  m("gala", "ガーラ", "分譲", "FJネクスト", r("ガーラ(?!便利|ンド)(?=[・･ ]|シティ|レジデンス|ステーション|ステージ|[一-龯])")),
  m("grandsuite", "グランスイート", "分譲", "丸紅", r("グランスイート")),
  m("atlas", "アトラス", "分譲", "旭化成ホームズ", r("アトラス(?=[一-龯]|タワー|ガーデン|$)")),
  m("initia", "イニシア", "分譲", "コスモスイニシア", r("イニシア")),
  m("wakore", "ワコーレ", "分譲", "和田興産", r("ワコーレ")),
  // ---- 賃貸マンション ----
  m("parkaxis", "パークアクシス", "賃貸", "三井不動産レジデンシャル", r("(?:パークアクシス|park ?axis)")),
  // パークキューブ：三井不動産系の日本アコモデーションファンド投資法人が持つ賃貸マンション（2026-12-03 ユーザー指摘「パークキューブは入ってる？」）
  m("parkcube", "パークキューブ", "賃貸", "日本アコモデーションファンド投資法人（三井不動産系）", r("(?:パークキューブ|park ?cube)")),
  m("latour", "ラ・トゥール", "賃貸", "住友不動産", /^ラ[・･]トゥール(?![・･])\S/, [T23, SAPPORO]),
  m("primemaison", "プライムメゾン", "賃貸", "積水ハウス不動産グループ", r("プライムメゾン")),
  m("comforia", "コンフォリア", "賃貸", "東急不動産", r("(?:コンフォリア|comforia)")),
  m("residia", "レジディア", "賃貸", "伊藤忠リート・マネジメント", r("(?:レジディア|residia)")),
  // ---- オフィスビル ----
  o("sumitomo-bldg", "住友不動産○○ビル", "住友不動産", /^住友不動産/),
  o("mitsui-bldg", "○○三井ビルディング・東京ミッドタウン", "三井不動産", /三井(?!住友)(?:ビル|ビルディング)|^東京ミッドタウン|三井タワー/),
  o("marunouchi", "丸ビル・新丸ビル・丸の内○○ビル", "三菱地所", /^(?:新?丸の?内(?:ビル|ビルディング|パークビル|オアゾ|永楽ビル|二重橋ビル|テラス)|新?丸ビル|丸の内[一-龯ぁ-んァ-ヶ\d]*ビル(?:ディング)?$)/, [T23]),
  o("mori-hills", "○○ヒルズ・森タワー", "森ビル", /^(?:六本木|虎ノ門|アーク|麻布台|表参道|愛宕グリーン|元麻布|オランダ)ヒルズ|(?:森|MORI)(?:JP)?タワー|^(?:ARK|ROPPONGI|TORANOMON|AZABUDAI) HILLS/i, [T23]),
  o("mori-bldg", "○○森ビル", "森ビル", /^(?:第\d+|\d+|虎ノ門\d*|西新橋\d*|新橋\d*|赤坂\d*|六本木\d*|愛宕|愛宕山|日本橋|後楽|恵比寿|神谷町|飯倉|芝公園|田町|元赤坂)森ビル$/, [T23]),
  o("tatemono-bldg", "東京建物○○ビル", "東京建物", /^東京建物/),
  o("hulic", "ヒューリック○○ビル", "ヒューリック", /^ヒューリック/),
  o("pmo", "PMO・H¹O", "野村不動産", /^(?:PMO|H[1¹]O|H[1¹]T)/i),
  o("urbannet", "アーバンネット○○ビル", "NTT都市開発", /^アーバンネット/),
  o("trust", "○○トラストタワー・トラストシティ", "森トラスト", /トラスト(?:タワー|シティ)/, [T23]),
  o("tokyu-office", "渋谷ソラスタ・渋谷サクラステージ等", "東急不動産", /^渋谷(?:ソラスタ|フクラス|サクラステージ)|^Shibuya Sakura Stage/i),
  o("nbf", "NBF○○", "日本ビルファンド投資法人", /^NBF/),
  o("kdx", "KDX○○", "KDX不動産投資法人", /^KDX/),
  o("jre", "JRE○○", "ジャパンリアルエステイト投資法人", /^JRE/),
  o("nissay", "日本生命○○ビル・ニッセイ○○ビル", "日本生命", /^(?:日本生命|ニッセイ)[^保]*ビル/),
  o("meijiyasuda", "明治安田生命○○ビル", "明治安田生命", /^明治安田生命.*ビル/),
  o("dai-ichi", "第一生命○○ビル", "第一生命", /^第一生命.*ビル/),
  o("orix", "オリックス○○ビル", "オリックス不動産", /^オリックス.*ビル/),
  o("kowa", "興和○○ビル", "日鉄興和不動産", /^興和.*ビル/),
  o("nichido", "日土地○○ビル", "中央日本土地建物", /^日土地/),
  o("daibiru", "ダイビル", "ダイビル", /^(?:新?ダイビル|.*ダイビル(?:本館)?$)/),
];

export interface BrandProfile {
  launched?: string;
  official_url?: string;
  official_count?: string;
  grades?: string[];
  management?: string;
  facts?: string[];
  sources?: string[];
}
export interface BrandProfilesFile {
  note?: string;
  brands: Record<string, BrandProfile>;
}

/** 建物名に合うブランド（最初に合ったもの） */
export function brandOfName(kind: BrandKind, name: string | null | undefined, lng?: number | null, lat?: number | null): Brand | null {
  if (!name) return null;
  const n = name.normalize("NFKC").trim();
  const inArea = (b: Brand) => !b.area || lng == null || lat == null || b.area.some(([w, s, e, nn]) => lng >= w && lng <= e && lat >= s && lat <= nn);
  return BRANDS.find((b) => b.kind === kind && b.re.test(n) && inArea(b)) ?? null;
}

export interface BrandRow {
  brand: Brand;
  /** 地図で会社の情報が出ている建物のうち、名前がブランドに合う数 */
  buildings: number;
  /** 多い地域（上位3つ） */
  areas: [string, number][];
  /** 例の建物名（3つまで） */
  examples: string[];
  profile: BrandProfile | null;
}

/** 一覧の行（テストしやすいよう画面から切り離す）。地図の建物の多い順 */
export function brandRows(kind: BrandKind, buildings: Iterable<{ name: string; lng: number | null; lat: number | null }>, profiles: BrandProfilesFile | null): BrandRow[] {
  const rows = new Map<string, BrandRow & { areaCount: Map<string, number> }>();
  for (const b of BRANDS) if (b.kind === kind) rows.set(b.id, { brand: b, buildings: 0, areas: [], examples: [], profile: profiles?.brands[b.id] ?? null, areaCount: new Map() });
  for (const x of buildings) {
    const b = brandOfName(kind, x.name, x.lng, x.lat);
    if (!b) continue;
    const row = rows.get(b.id)!;
    row.buildings++;
    if (row.examples.length < 3) row.examples.push(x.name.normalize("NFKC"));
    const a = areaOf(x.lng, x.lat);
    if (a) row.areaCount.set(a, (row.areaCount.get(a) ?? 0) + 1);
  }
  return [...rows.values()]
    .map(({ areaCount, ...row }) => ({ ...row, areas: [...areaCount].sort((a, b) => b[1] - a[1]).slice(0, 3) }))
    .sort((a, b) => b.buildings - a.buildings || a.brand.name.localeCompare(b.brand.name, "ja"));
}
