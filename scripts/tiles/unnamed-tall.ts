/**
 * 名前のない高い建物（高さ30m以上、または10階以上）の一覧を作る（名前を付ける作業の対象）
 *   npx tsx scripts/tiles/unnamed-tall.ts <japan-buildings.pmtiles> [出力=../re-corp-map-work/out/unnamed-tall.json]
 * 出力：[[cid, 経度, 緯度, 高さm|null, 階数|null], ...]（外周の最初の頂点の位置。stats.ts と同じ走査）
 */
import { open } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const file = process.argv[2];
if (!file) throw new Error("usage: stats.ts <pmtiles>");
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
const Z = 14;
const lon2x = (lon: number) => Math.floor(((lon + 180) / 360) * 2 ** Z);
const lat2y = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * 2 ** Z);
};
const tile2lon = (x: number) => (x / 2 ** Z) * 360 - 180;
const tile2lat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** Z))) * 180) / Math.PI;

const OUT = process.argv[3] ?? "../re-corp-map-work/out/unnamed-tall.json";
const out: [string, number, number, number | null, number | null][] = [];
const [x0, x1, y0, y1] = [lon2x(h.minLon), lon2x(h.maxLon), lat2y(h.maxLat), lat2y(h.minLat)];
for (let x = x0; x <= x1; x++) {
  for (let y = y0; y <= y1; y++) {
    const r = await pm.getZxy(Z, x, y);
    if (!r) continue;
    const layer = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;
    if (!layer) continue;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      const p = f.properties as Record<string, string | number | boolean>;
      if (typeof p.name === "string" && p.name) continue;
      const hm = typeof p.height === "number" ? p.height : null;
      const lv = typeof p.levels === "number" ? p.levels : null;
      if (!((hm ?? 0) >= 30 || (lv ?? 0) >= 10)) continue;
      const p0 = f.loadGeometry()[0]?.[0];
      if (!p0 || p0.x < 0 || p0.y < 0 || p0.x >= layer.extent || p0.y >= layer.extent) continue;
      const lon = tile2lon(x + p0.x / layer.extent), lat = tile2lat(y + p0.y / layer.extent);
      out.push([String(p.cid ?? f.id), +lon.toFixed(6), +lat.toFixed(6), hm, lv]);
    }
  }
}
writeFileSync(OUT, JSON.stringify(out));
console.log(`名前のない高い建物 ${out.length}棟 → ${OUT}`);
