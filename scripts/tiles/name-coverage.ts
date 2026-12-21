/**
 * タップできる建物のうち、名前が出る建物の割合を実測する（地図の元データの名前＋資料から推定した呼び名）
 *   npx tsx scripts/tiles/name-coverage.ts [japan-buildings.pmtiles]
 * 出力: data/reports/name-coverage.json と、名前の出ない高い建物の一覧 ../re-corp-map-work/out/unnamed-tappable.json
 *   （[cid, 経度, 緯度, 高さm|null, 階数|null]。stats.ts と同じ走査：外周の最初の頂点がその区画にある地物だけ数える）
 */
import { open } from "node:fs/promises";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { isTappableCandidate } from "../../src/domain/candidateRules";

const ROOT = join(import.meta.dirname, "..", "..");
const file = process.argv[2] ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");

// 画面で名前が出る建物（会社の情報がある建物の名前・資料の物件名などの呼び名）
const inferred = new Set<string>();
const hi = JSON.parse(readFileSync(join(ROOT, "public/data/hints/index.json"), "utf8")) as { buildings: Record<string, [string, ...unknown[]]> };
for (const [cid, b] of Object.entries(hi.buildings)) if (typeof b[0] === "string" && b[0].trim()) inferred.add(cid);
const nd = join(ROOT, "public/data/names/r");
if (existsSync(nd))
  for (const f of readdirSync(nd))
    for (const [cid, a] of Object.entries(JSON.parse(readFileSync(join(nd, f), "utf8")) as Record<string, [string, string][]>))
      if (a.some(([n, k]) => n && k.startsWith("name:"))) inferred.add(cid);

const fh = await open(file, "r");
const source: Source = {
  getKey: () => file,
  getBytes: async (offset, length) => {
    const buf = Buffer.alloc(length);
    await fh.read(buf, 0, length, offset);
    return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + length) };
  },
};
const pm = new PMTiles(source);
const h = await pm.getHeader();
const Z = 14, N = 2 ** Z;
const lon2x = (lon: number) => Math.floor(((lon + 180) / 360) * N);
const lat2y = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * N);
const AREAS: Record<string, [number, number, number, number]> = { "東京23区（概略矩形）": [139.56, 35.52, 139.92, 35.82], "大阪市（概略矩形）": [135.4, 34.58, 135.6, 34.75] };
type C = { tappable: number; osm: number; inferred: number };
const z = (): C => ({ tappable: 0, osm: 0, inferred: 0 });
const total = z();
const area: Record<string, C> = Object.fromEntries(Object.keys(AREAS).map((k) => [k, z()]));
const band: Record<string, C> = { "50m以上": z(), "30〜50m": z(), "10階以上（高さ不明）": z(), "その他": z() };
const unnamed: [string, number, number, number | null, number | null][] = [];
const [x0, x1, y0, y1] = [lon2x(h.minLon), lon2x(h.maxLon), lat2y(h.maxLat), lat2y(h.minLat)];
for (let x = x0; x <= x1; x++)
  for (let y = y0; y <= y1; y++) {
    const r = await pm.getZxy(Z, x, y);
    if (!r) continue;
    const layer = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;
    if (!layer) continue;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      const p0 = f.loadGeometry()[0]?.[0];
      if (!p0 || p0.x < 0 || p0.y < 0 || p0.x >= layer.extent || p0.y >= layer.extent) continue;
      const p = f.properties as Record<string, string | number | boolean>;
      const tags = { building: typeof p.building === "string" ? p.building : null, name: typeof p.name === "string" ? p.name : null, height: typeof p.height === "number" ? p.height : null, levels: typeof p.levels === "number" ? p.levels : null };
      if (!isTappableCandidate(tags)) continue;
      const cid = String(p.cid ?? f.id);
      const lon = ((x + p0.x / layer.extent) / N) * 360 - 180;
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + p0.y / layer.extent)) / N))) * 180) / Math.PI;
      const osm = !!tags.name, inf = !osm && inferred.has(cid);
      const b = tags.height != null && tags.height >= 50 ? "50m以上" : tags.height != null && tags.height >= 30 ? "30〜50m" : tags.height == null && (tags.levels ?? 0) >= 10 ? "10階以上（高さ不明）" : "その他";
      for (const c of [total, band[b], ...Object.entries(AREAS).filter(([, a]) => lon >= a[0] && lon <= a[2] && lat >= a[1] && lat <= a[3]).map(([k]) => area[k])]) {
        c.tappable++;
        if (osm) c.osm++;
        if (inf) c.inferred++;
      }
      if (!osm && !inf && b !== "その他") unnamed.push([cid, +lon.toFixed(6), +lat.toFixed(6), tags.height, tags.levels]);
    }
  }
const pct = (c: C) => ({ ...c, osm_pct: +((100 * c.osm) / c.tappable).toFixed(1), shown_pct: +((100 * (c.osm + c.inferred)) / c.tappable).toFixed(1) });
const out = { measured_at: new Date().toISOString(), file, total: pct(total), band: Object.fromEntries(Object.entries(band).map(([k, c]) => [k, pct(c)])), area: Object.fromEntries(Object.entries(area).map(([k, c]) => [k, pct(c)])) };
console.log(JSON.stringify(out, null, 1));
writeFileSync(join(ROOT, "data/reports/name-coverage.json"), JSON.stringify(out, null, 1) + "\n");
unnamed.sort((a, b) => (b[3] ?? (b[4] ?? 0) * 3.3) - (a[3] ?? (a[4] ?? 0) * 3.3));
writeFileSync(join(ROOT, "../re-corp-map-work/out/unnamed-tappable.json"), JSON.stringify(unnamed));
console.log("名前の出ない高い建物", unnamed.length);
await fh.close();
