/**
 * 東京23区の高さ30m以上（PLATEAU 実測）の建物のうち、名前・会社の情報がないものを数える（2026-12-03 ユーザー指示「高さ30m以上の東京の建物は名前と建物情報が欠けてそう。まずスクリプトで行ける範囲で」）
 *   npx tsx scripts/tall/tall-audit.ts [japan-buildings.pmtiles]
 * 出力: ../re-corp-map-work/tall/t23-tall.json（cid → 高さ・中心・OSM の名前・施設名・参考情報の有無）
 */
import { open } from "node:fs/promises";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const ROOT = join(import.meta.dirname, "..", "..");
const WORK = join(ROOT, "..", "re-corp-map-work", "tall");
mkdirSync(WORK, { recursive: true });
const file = process.argv[2] ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const MIN_H = 30;

// 高さ（OSM の建物 cid → m）と、地図にない PLATEAU の建物
const PL = join(ROOT, "public/data/plateau");
const tall = new Map<string, number>();
const extra: { id: string; h: number; lng: number; lat: number }[] = [];
for (const f of readdirSync(PL).filter((f) => f.startsWith("t23-"))) {
  if (f.endsWith(".json")) for (const [cid, h] of Object.entries(JSON.parse(readFileSync(join(PL, f), "utf8")).heights as Record<string, number>)) if (h >= MIN_H) tall.set(cid, h);
  if (f.endsWith("-extra.geojson"))
    for (const ft of JSON.parse(readFileSync(join(PL, f), "utf8")).features) {
      if (ft.properties.h < MIN_H) continue;
      const ring = ft.geometry.coordinates[0] as number[][];
      extra.push({ id: ft.properties.id, h: ft.properties.h, lng: ring.reduce((s, p) => s + p[0], 0) / ring.length, lat: ring.reduce((s, p) => s + p[1], 0) / ring.length });
    }
}
console.log({ 地図の建物で30m以上: tall.size, 地図にない建物で30m以上: extra.length });

// 地図の建物の名前（OSM）と形
const fh = await open(file, "r");
const source: Source = { getKey: () => file, getBytes: async (o, l) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } };
const pm = new PMTiles(source);
const hd = await pm.getHeader();
const Z = hd.maxZoom, n = 2 ** Z;
const lon2x = (lon: number) => Math.floor(((lon + 180) / 360) * n);
const lat2y = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
type Row = { h: number; lng: number; lat: number; ring: number[][]; osm_name: string; poi: string[]; hint: boolean; research: boolean; research_name: string };
const rows = new Map<string, Row>();
const BOX = [139.56, 35.52, 139.92, 35.82];
for (let x = lon2x(BOX[0]); x <= lon2x(BOX[2]); x++)
  for (let y = lat2y(BOX[3]); y <= lat2y(BOX[1]); y++) {
    const t = await pm.getZxy(Z, x, y);
    if (!t?.data) continue;
    let buf = Buffer.from(t.data);
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
    const L = new VectorTile(new Pbf(buf)).layers.building;
    if (!L) continue;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      const cid = String(f.properties.cid ?? "");
      const h = tall.get(cid);
      if (h === undefined || rows.has(cid)) continue;
      const g = f.toGeoJSON(x, y, Z).geometry as { type: string; coordinates: any };
      const ring: number[][] = g.type === "Polygon" ? g.coordinates[0] : g.type === "MultiPolygon" ? g.coordinates[0][0] : [];
      if (!ring.length) continue;
      rows.set(cid, { h, ring, lng: ring.reduce((s, p) => s + p[0], 0) / ring.length, lat: ring.reduce((s, p) => s + p[1], 0) / ring.length, osm_name: String(f.properties.name ?? "").trim(), poi: [], hint: false, research: false, research_name: "" });
    }
  }
// 中にある施設の名前（OSM の点。public/data/names/r）・参考情報（hints）・調査データ
for (const f of readdirSync(join(ROOT, "public/data/names/r"))) {
  const m = JSON.parse(readFileSync(join(ROOT, "public/data/names/r", f), "utf8")) as Record<string, [string, string][]>;
  for (const [cid, list] of Object.entries(m)) { const r = rows.get(cid); if (r) r.poi = list.map((x) => x[0]); }
}
const hints = JSON.parse(readFileSync(join(ROOT, "public/data/hints/index.json"), "utf8")).buildings as Record<string, unknown>;
const R = JSON.parse(readFileSync(join(ROOT, "data/focus/research.json"), "utf8")).buildings as Record<string, { name: string | null; relations: unknown[] }>;
for (const [cid, r] of rows) {
  r.hint = !!hints[cid];
  const x = R[cid];
  if (x) { r.research = x.relations.length > 0; r.research_name = x.name ?? ""; }
}
const all = [...rows.values()];
const named = (r: Row) => !!(r.osm_name || r.research_name);
const cnt = (f: (r: Row) => boolean, min = MIN_H) => all.filter((r) => r.h >= min && f(r)).length;
for (const min of [30, 60, 100])
  console.log(`${min}m以上`, { 地図の建物: cnt(() => true, min), 名前あり: cnt(named, min), 名前なしで施設名あり: cnt((r) => !named(r) && r.poi.length > 0, min), 名前も施設名もない: cnt((r) => !named(r) && !r.poi.length, min), 会社の情報あり: cnt((r) => r.hint || r.research, min), 会社の情報なし: cnt((r) => !r.hint && !r.research, min) });
console.log({ 地図で形が見つからない: tall.size - rows.size });
writeFileSync(join(WORK, "t23-tall.json"), JSON.stringify({ rows: Object.fromEntries([...rows].map(([cid, r]) => [cid, { ...r, ring: r.ring.map(([a, b]) => [+a.toFixed(6), +b.toFixed(6)]) }])), extra }));
