/**
 * 全国建物タイルから「名前のある建物」の索引を作る（物件名だけの一覧を地図の建物と照合するため）
 *   npx tsx scripts/tiles/name-index.ts <japan-buildings.pmtiles> <out.json>
 * 出力: { 正規化名: [{ cid, lng, lat }] }（同名の建物は配列に複数入る）
 */
import { writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { normName } from "../lib/locate";

const [file, outFile] = process.argv.slice(2);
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
const n = 2 ** Z;
const lon2x = (lon: number) => Math.floor(((lon + 180) / 360) * n);
const lat2y = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
const idx: Record<string, { cid: string; lng: number; lat: number }[]> = {};
for (let x = lon2x(h.minLon); x <= lon2x(h.maxLon); x++)
  for (let y = lat2y(h.maxLat); y <= lat2y(h.minLat); y++) {
    const r = await pm.getZxy(Z, x, y);
    if (!r) continue;
    const L = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;
    if (!L) continue;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      const name = f.properties.name;
      if (typeof name !== "string") continue;
      const p0 = f.loadGeometry()[0]?.[0];
      if (!p0 || p0.x < 0 || p0.y < 0 || p0.x >= L.extent || p0.y >= L.extent) continue;
      const lng = ((x + p0.x / L.extent) / n) * 360 - 180;
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + p0.y / L.extent)) / n))) * 180) / Math.PI;
      const k = normName(name);
      if (k.length < 3) continue;
      (idx[k] ??= []).push({ cid: String(f.properties.cid), lng: Math.round(lng * 1e6) / 1e6, lat: Math.round(lat * 1e6) / 1e6 });
    }
  }
writeFileSync(outFile, JSON.stringify(idx));
console.log({ names: Object.keys(idx).length });
await fh.close();
