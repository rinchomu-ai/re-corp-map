/**
 * 公開する dist に、会社の情報がある建物の高さを1つにまとめた dist/data/list-heights.json を作る（一覧の「高さ順」用。2026-12-29）
 * 値の意味と決め方は src/domain/listHeight.ts。元はどれも公開済みのデータ（PLATEAU 実測・地図の形のタグ・資料の文章）
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { listHeight } from "../../src/domain/listHeight";
import type { BuildingSplits } from "../../src/domain/buildingSplits";

const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const fix = new Set<string>(read("public/data/heights/fix.json").cids);
const text = read("public/data/heights/text.json").heights as Record<string, (number | null)[]>;
const type = read("public/data/heights/type.json").heights as Record<string, number>;
const tags = read("data/curated/building-tags.json") as Record<string, [number | null, number | null, string | null]>;
for (const s of (read("data/curated/building-splits.json") as BuildingSplits).parts) tags[s.cid] = [s.height ?? null, s.levels, null];
const cids = new Set<string>();
for (const f of readdirSync("public/data/hd")) if (f.endsWith(".json")) for (const cid of Object.keys(read(`public/data/hd/${f}`))) cids.add(cid);
// 独自の建物候補（確認済みの建物はこちらにある）
for (const f of read("public/data/candidates.geojson").features as { properties: { candidate_id: string; height_m: number | null; levels: number | null } }[]) {
  const cid = f.properties.candidate_id.replace(/^osm:/, "");
  cids.add(cid);
  tags[cid] ??= [f.properties.height_m, f.properties.levels, null];
}
const measured = new Map<string, number>();
const floors = new Map<string, number>();
for (const f of readdirSync("public/data/plateau")) {
  if (!f.endsWith(".json") || f === "index.json") continue;
  const a = read(`public/data/plateau/${f}`) as { heights?: Record<string, number>; floors?: Record<string, [number, number]> };
  for (const [cid, h] of Object.entries(a.heights ?? {})) if (cids.has(cid) && !fix.has(cid)) measured.set(cid, h);
  for (const [cid, v] of Object.entries(a.floors ?? {})) if (cids.has(cid) && v[0]) floors.set(cid, v[0]);
}
const out: Record<string, number> = {};
for (const cid of cids) {
  const t = text[cid];
  const h = listHeight(measured.get(cid) ?? null, tags[cid]?.[0] ?? null, tags[cid]?.[1] ?? floors.get(cid) ?? null, { height: t?.[0] ?? null, levels: t?.[1] ?? null, guess: type[cid] ?? null });
  if (h !== null) out[cid] = h;
}
const n = Object.keys(out).length;
if (n < 10000) throw new Error(`高さの分かる建物が ${n} 件しかありません`);
const s = JSON.stringify(out);
writeFileSync("dist/data/list-heights.json", s);
console.log(`一覧の高さ: ${n.toLocaleString()}棟 / ${cids.size.toLocaleString()}棟（${Math.round(s.length / 1024)}KB）`);
