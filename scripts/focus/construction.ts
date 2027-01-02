/**
 * 建設中・建設予定の場所（OSM の landuse=construction と building=construction）を地図の印用にまとめる（2027-01-03・通信なし）
 *   npx tsx scripts/focus/construction.ts [--write] → data/curated/construction-sites.json（publish.ts が public/data/construction.json にする）
 * 先に scripts/tiles/japan-construction.yml で ../re-corp-map-work/out/japan-construction.pmtiles を作る
 */
import { readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { PMTiles, tileIdToZxy } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { union } from "polyclip-ts";
import { keepSite, siteStatus } from "../../src/domain/construction";
type Ring = [number, number][];
const W = "../re-corp-map-work/out/";
async function reader(file: string) {
  const fh = await open(file, "r");
  return { fh, pm: new PMTiles({ getKey: () => file, getBytes: async (o: number, l: number) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) as ArrayBuffer }; } }) };
}
const A = await reader(W + "japan-construction.pmtiles"), B = await reader(W + "japan-buildings.pmtiles");
const h = await A.pm.getHeader(), tiles: [number, number][] = [];
const src = (A.pm as unknown as { source: never; cache: { getDirectory: (s: never, o: number, l: number, h: unknown) => Promise<{ tileId: number; runLength: number; offset: number; length: number }[]> } });
const walk = async (o: number, l: number): Promise<void> => { for (const e of await src.cache.getDirectory(src.source, o, l, h)) { if (!e.runLength) await walk(h.leafDirectoryOffset + e.offset, e.length); else for (let i = 0; i < e.runLength; i++) { const [z, x, y] = tileIdToZxy(e.tileId + i); if (z === 14) tiles.push([x, y]); } } };
await walk(h.rootDirectoryOffset, h.rootDirectoryLength);
const S = new Map<string, { p: Record<string, string>; g: Ring[][]; t: [number, number][] }>();
for (const [x, y] of tiles) {
  const r = await A.pm.getZxy(14, x, y), L = r && new VectorTile(new Pbf(new Uint8Array(r.data))).layers.con; if (!L) continue;
  for (let i = 0; i < L.length; i++) { const f = L.feature(i), g = f.toGeoJSON(x, y, 14).geometry as { type: string; coordinates: never }, s = String(f.properties.sid); let v = S.get(s); if (!v) S.set(s, (v = { p: f.properties as never, g: [], t: [] })); v.t.push([x, y]); v.g.push(...(g.type === "Polygon" ? [g.coordinates as Ring[]] : (g.coordinates as Ring[][]))); }
}
const area = (r: Ring) => { const k = Math.cos((r[0][1] * Math.PI) / 180) * 111320; let a = 0; r.forEach((p, i) => { const q = r[(i + 1) % r.length]; a += (p[0] - r[0][0]) * k * (q[1] - r[0][1]) * 110574 - (q[0] - r[0][0]) * k * (p[1] - r[0][1]) * 110574; }); return Math.abs(a / 2); };
const inRing = (x: number, y: number, r: Ring) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
const X = JSON.parse(readFileSync("public/data/hints/index.json", "utf8")).buildings as Record<string, [string, string, number, number, unknown[][]]>;
const cache = new Map<string, { cid: string; n: string; x: number; y: number; h: number }[]>();
const blds = async (x: number, y: number) => { const k = `${x}/${y}`; let c = cache.get(k); if (c) return c; c = []; const r = await B.pm.getZxy(14, x, y), L = r && new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building; for (let i = 0; L && i < L.length; i++) { const f = L.feature(i), g = f.toGeoJSON(x, y, 14).geometry as { type: string; coordinates: never }, o = (g.type === "Polygon" ? g.coordinates[0] : (g.coordinates[0] as Ring[])[0]) as Ring; c.push({ cid: String(f.properties.cid), n: String(f.properties.name ?? ""), x: o.reduce((s, p) => s + p[0], 0) / o.length, y: o.reduce((s, p) => s + p[1], 0) / o.length, h: Number(f.properties.height ?? 0) }); } cache.set(k, c); return c; };
const out: unknown[] = [], n: Record<string, number> = {}, add = (k: string, v = 1) => (n[k] = (n[k] ?? 0) + v), ex: string[] = [];
for (const [sid, v] of S) {
  const why = keepSite(v.p); if (why) { add("除外：" + why); continue; }
  const g = (v.g.length > 1 ? union(...(v.g.map((q) => [q]) as unknown as [never])) : v.g) as Ring[][], m2 = g.reduce((s, q) => s + area(q[0]), 0);
  if (m2 < 40) { add("除外：小さい"); continue; }
  if (m2 > 300000) { add("除外：広すぎる"); continue; }
  const ins = new Map<string, { n: string; h: number }>(); for (const [x, y] of v.t) for (const b of await blds(x, y)) if (g.some((q) => inRing(b.x, b.y, q[0]))) ins.set(b.cid, b);
  const info = [...ins].filter(([c]) => X[c]?.[4]?.length), none = [...ins].filter(([c]) => !X[c]?.[4]?.length);
  add("残す"); if (ins.size) add("中に棟がある場所"); add("中の棟（会社あり）", info.length); add("中の棟（会社なし）", none.length); add("状態：" + siteStatus(v.p)); if (v.p.name) add("名前あり");
  if (ins.size > 3) ex.push(`${v.p.name ?? sid}(${ins.size}棟 ${Math.round(m2)}㎡)`);
  out.push({ id: sid, name: v.p.name ?? v.p.description ?? "", status: siteStatus(v.p), open: v.p.opening_date ?? "", operator: v.p.operator ?? "", seen: v.p.check_date ?? "", levels: Number(v.p.levels) || null, polygon: g.map((q) => q.map((r) => r.map((p) => [+p[0].toFixed(6), +p[1].toFixed(6)]))), inside: none.map(([c]) => c) });
}
await A.fh.close(); await B.fh.close(); console.log(n); console.log(ex.slice(0, 40).join("｜"));
if (process.argv.includes("--write")) writeFileSync("data/curated/construction-sites.json", `{"note":"建設中・建設予定の場所（OpenStreetMap、ODbL）。scripts/focus/construction.ts が作る","as_of":"2026-11-29","sites":[\n${out.map((o) => JSON.stringify(o)).join(",\n")}\n]}\n`);
