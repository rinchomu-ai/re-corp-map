/**
 * 全国建物タイル（PMTiles）の実測：建物数・タップ対象数・タグ充足率
 *   npx tsx scripts/tiles/stats.ts <path/to/japan-buildings.pmtiles>
 *
 * z14（全件を含む最大ズーム）の全タイルを走査する。タイル境界をまたぐ建物の二重計上を避けるため、
 * 外周の最初の頂点がそのタイル内にある地物だけを数える（近似）。
 */
import { open } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { isTappableCandidate } from "../../src/domain/candidateRules";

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

// 参考：主要都市の概略範囲（行政界ではない矩形）
const AREAS: Record<string, [number, number, number, number]> = {
  "東京23区（概略矩形）": [139.56, 35.52, 139.92, 35.82],
  "大阪市（概略矩形）": [135.4, 34.58, 135.6, 34.75],
  "札幌市中心（概略矩形）": [141.25, 42.98, 141.45, 43.12],
  "渋谷〜原宿・表参道（初期エリア）": [139.6935, 35.6545, 139.7165, 35.6725],
};

const total = { buildings: 0, tappable: 0, named: 0, height: 0, levels: 0, typed: 0, tiles: 0 };
const area: Record<string, { buildings: number; tappable: number }> = Object.fromEntries(Object.keys(AREAS).map((k) => [k, { buildings: 0, tappable: 0 }]));
const t0 = Date.now();
const [x0, x1, y0, y1] = [lon2x(h.minLon), lon2x(h.maxLon), lat2y(h.maxLat), lat2y(h.minLat)];
console.log(`bounds ${h.minLon},${h.minLat} - ${h.maxLon},${h.maxLat}; z14 grid ${x1 - x0 + 1} x ${y1 - y0 + 1}`);

for (let x = x0; x <= x1; x++) {
  for (let y = y0; y <= y1; y++) {
    const r = await pm.getZxy(Z, x, y);
    if (!r) continue;
    total.tiles++;
    const layer = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;
    if (!layer) continue;
    const lon = tile2lon(x + 0.5);
    const lat = tile2lat(y + 0.5);
    const inAreas = Object.entries(AREAS).filter(([, b]) => lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3]).map(([k]) => k);
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      const p0 = f.loadGeometry()[0]?.[0];
      if (!p0 || p0.x < 0 || p0.y < 0 || p0.x >= layer.extent || p0.y >= layer.extent) continue;
      const p = f.properties as Record<string, string | number | boolean>;
      const tags = {
        building: typeof p.building === "string" ? p.building : null,
        name: typeof p.name === "string" ? p.name : null,
        height: typeof p.height === "number" ? p.height : null,
        levels: typeof p.levels === "number" ? p.levels : null,
      };
      const tap = isTappableCandidate(tags);
      total.buildings++;
      if (tap) total.tappable++;
      if (tags.name) total.named++;
      if (tags.height !== null) total.height++;
      if (tags.levels !== null) total.levels++;
      if (tags.building && tags.building !== "yes") total.typed++;
      for (const k of inAreas) {
        area[k].buildings++;
        if (tap) area[k].tappable++;
      }
    }
  }
}
const out = { measured_at: new Date().toISOString(), file, seconds: Math.round((Date.now() - t0) / 1000), total, area };
console.log(JSON.stringify(out, null, 2));
writeFileSync("data/reports/national-tiles-stats.json", JSON.stringify(out, null, 2) + "\n");
await fh.close();
