/** 検索用ページ（src/seo/pages.ts）に載せる建物を、公開データから選ぶ。select.ts（住所を調べる）と build-seo.ts（公開時）で共用 */
import { readdirSync, readFileSync } from "node:fs";
import { ROLE_ORDER } from "../../src/seo/pages";

export interface Item { role: string; company: string; source: string; reference_urls?: string[]; flags?: string[]; valid_to?: string | null }
interface HdBuilding { building_label?: string | null; lng?: number | null; lat?: number | null; items: Item[] }
export interface Picked { cid: string; name: string; at: [number, number]; items: Item[]; year: number | null; score: number }

export const MAX_PAGES = 5000;
const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));

/** ページに載せてよい関係：出典があり、推定・位置や名前の確認が済んでいないものを除く */
export function solid(i: Item): boolean {
  if (!ROLE_ORDER.includes(i.role) || !i.reference_urls?.length || i.valid_to) return false;
  if (!["research", "official_site", "jawiki"].includes(i.source)) return false;
  const f = (i.flags ?? []).join("；");
  return /個別調査でも確認/.test(f) || !/推定|不一致|未確認・|位置は未確認|一部一致|可能性|入居/.test(f);
}
/** 名前だけで分かる建物か（計画中の仮の名前・「〇件が入る建物」・個人宅などは載せない） */
const GENERIC = /^(?:タワー|セントラル|ノース|サウス|イースト|ウエスト|ウェスト|センター|ビルディング|ビル|オフィス|レジデンス|棟|館|東|西|南|北|本|新|別|中央|病|主|校舎|体育|図書|駅|市役所|区役所|TOWER|EAST|WEST|NORTH|SOUTH|CENTRAL|BUILDING|[A-Z]|[\d\s・\-()ー号街区第])+$/i;
export const goodName = (n: string) => n.length >= 4 && !GENERIC.test(n) && !/が入る建物|名前なし|計画|仮称|推定|新築工事|プロジェクト|地図上は|[^官公]邸|様$|^(ユニクロ|セブン-?イレブン|ローソン|ファミリーマート|ニトリ|ドン・キホーテ|イトーヨーカドー|マクドナルド|西友|ライフ|オーケー|ヤマダデンキ|ケーズデンキ|コーナン)$|^(東京|大阪|本社|第)?[^\s]{0,2}(ビル|マンション|住宅|アパート|倉庫|工場)$/.test(n);

export function pick(): Picked[] {
  const heights = heightsOf();
  const at = read("data/curated/building-places.json") as Record<string, [number, number]>;
  const all: Picked[] = [];
  for (const f of readdirSync("public/data/hd")) {
    if (!f.endsWith(".json")) continue;
    for (const [cid, b] of Object.entries(read(`public/data/hd/${f}`) as Record<string, HdBuilding>)) {
      const name = b.building_label?.normalize("NFKC").trim();
      const p = at[cid] ?? (typeof b.lng === "number" && typeof b.lat === "number" ? [b.lng, b.lat] : null);
      if (!name || !p || !/^(way|relation)\/\d+$/.test(cid) || /^way\/9000000/.test(cid) || !goodName(name)) continue;
      // 「野村建設工業建設」のように、同じ役割の会社名に「建設」が重なった切り出しの失敗は載せない
      const items = b.items.filter(solid).filter((i, _, l) => !l.some((o) => o.role === i.role && i.company === `${o.company}建設`));
      const roles = new Set(items.map((i) => i.role));
      if (roles.size < 2 || !(roles.has("general_contractor") || roles.has("developer"))) continue;
      const gc = items.find((i) => i.role === "general_contractor" && /竣工\s*(1[89]|20)\d\d/.test((i.flags ?? []).join()));
      const year = gc ? Number(/竣工\s*(\d{4})/.exec(gc.flags!.join())![1]) : null;
      const h = heights[cid] ?? 0;
      all.push({ cid, name, at: p as [number, number], items, year, score: roles.size * 2 + (roles.has("general_contractor") ? 2 : 0) + (roles.has("developer") ? 1 : 0) + (year ? 1 : 0) + Math.min(6, h / 20) });
    }
  }
  all.sort((a, b) => b.score - a.score || a.cid.localeCompare(b.cid));
  // 同じ名前で近くにあるもの（棟や部分に分かれた建物）は1つだけ
  const seen = new Map<string, [number, number][]>();
  return all.filter((x) => {
    const l = seen.get(x.name) ?? [];
    if (l.some((p) => Math.abs(p[0] - x.at[0]) < 0.01 && Math.abs(p[1] - x.at[1]) < 0.01)) return false;
    seen.set(x.name, [...l, x.at]);
    return true;
  });
}
export function heightsOf(): Record<string, number> {
  for (const f of ["dist/data/list-heights.json", "../re-corp-map-work/list-heights.json"]) try { return read(f); } catch { /* 次 */ }
  throw new Error("list-heights.json がありません（先に scripts/hints/build-list-heights.ts）");
}
