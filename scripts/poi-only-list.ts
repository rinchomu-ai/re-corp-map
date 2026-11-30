/**
 * 管理ページ用：建物の名前がなく、中の施設から「〇〇が入る建物」と呼んでいる建物の一覧を作る（2026-11-30 ユーザー指示・優先度高）
 * - もと：public/data/names/r/*.json（建物ごとの中の施設）。src/domain/poiNames.ts の poiLabel で「〜が入る建物」になるもの
 * - 建物そのものの名前が分かっている建物（都道府県の建物データ・参考情報の索引に名前がある）は外す
 * - 出力：public/data/admin/poi-only.json  { generated_at, count, rows: [[cid, 呼び名, 施設の数, 経度, 緯度], ...] }（施設の多い順）
 * 使い方：npx tsx scripts/poi-only-list.ts
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { poiLabel, type Poi } from "../src/domain/poiNames";

const named = new Set<string>();
const walk = (x: unknown, out: any[]) => {
  if (Array.isArray(x)) x.forEach((y) => walk(y, out));
  else if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    if (typeof o.cid === "string" && typeof o.lat === "number") out.push(o);
    else Object.values(o).forEach((y) => walk(y, out));
  }
  return out;
};
for (const f of readdirSync("data/focus").filter((f) => /^[a-z]+\.json$/.test(f) && !["research.json", "dev-sources.json"].includes(f)))
  for (const b of walk(JSON.parse(readFileSync(`data/focus/${f}`, "utf8")), [])) if (b.name && !/が入る建物$/.test(b.name)) named.add(b.cid);
const ix = JSON.parse(readFileSync("public/data/hints/index.json", "utf8"));
for (const [cid, v] of Object.entries<any>(ix.buildings)) if (v[0] && !/が入る建物$/.test(v[0])) named.add(cid);

// 位置は「名前だけの建物」の索引（names/l）から。なければ空
const pos = new Map<string, [number, number]>();
const rows: [string, string, number, number | null, number | null][] = [];
for (const f of readdirSync("public/data/names/r")) {
  const j = JSON.parse(readFileSync(`public/data/names/r/${f}`, "utf8")) as Record<string, Poi[] | { lng: number; lat: number; pois: Poi[] }>;
  for (const [cid, v] of Object.entries(j)) {
    if (named.has(cid)) continue;
    const pois = Array.isArray(v) ? v : v.pois;
    const l = poiLabel(pois);
    if (!l || l.asName) continue;
    const p = Array.isArray(v) ? pos.get(cid) : [v.lng, v.lat];
    rows.push([cid, l.label, new Set(pois.map((x) => x[0])).size, p?.[0] ?? null, p?.[1] ?? null]);
  }
}
// 位置：poi-names.json（建物ごとの経度・緯度）
try {
  const pn = JSON.parse(readFileSync("data/ingest/osm/poi-names.json", "utf8")) as { buildings: Record<string, { lng: number; lat: number }> };
  for (const r of rows) if (r[3] == null && pn.buildings[r[0]]) (r[3] = pn.buildings[r[0]].lng), (r[4] = pn.buildings[r[0]].lat);
} catch {
  // 位置がなくても一覧は作る
}
rows.sort((a, b) => b[2] - a[2] || a[1].localeCompare(b[1], "ja"));
mkdirSync("public/data/admin", { recursive: true });
writeFileSync("public/data/admin/poi-only.json", JSON.stringify({ generated_at: new Date().toISOString(), count: rows.length, rows }) + "\n", "utf8");
console.log({ count: rows.length, withPos: rows.filter((r) => r[3] != null).length, top: rows.slice(0, 8).map((r) => r[1]) });
