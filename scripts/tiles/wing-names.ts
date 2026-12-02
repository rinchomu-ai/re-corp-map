/**
 * 全国の建物タイルから、名前の最後が番号・記号の棟（1号棟・A棟・東棟・2番館など）の元の名前を取り出す（2026-12-02）
 *   npx tsx scripts/tiles/wing-names.ts [japan-buildings.pmtiles] [出力.json]
 * 建物名の索引は空白・長音を詰めた形なので、施設のまとめ（scripts/facility-groups.ts）で名前を出すときはこちらの元の名前を使う
 * 出力: { cid: [名前, 経度, 緯度] }（経度・緯度は建物の形の頂点の平均）
 */
import { open } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const [file = "../re-corp-map-work/out/japan-buildings.pmtiles", out = "../re-corp-map-work/out/wing-names.json"] = process.argv.slice(2);
const WING = /(?:第?[0-9０-９一二三四五六七八九十]+号?[棟館]|[A-ZＡ-Ｚa-z][-ー]?[棟館]|[東西南北中][棟館]|[0-9０-９]+番館|[0-9]+-[0-9]+号?棟)[)）]?$/;
const fh = await open(file, "r");
const source: Source = { getKey: () => file, getBytes: async (o, l) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } };
const pm = new PMTiles(source);
const h = await pm.getHeader();
const Z = h.maxZoom, n = 2 ** Z;
const lon2x = (lon: number) => Math.floor(((lon + 180) / 360) * n);
const lat2y = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
const res: Record<string, [string, number, number]> = {};
for (let x = lon2x(h.minLon); x <= lon2x(h.maxLon); x++)
  for (let y = lat2y(h.maxLat); y <= lat2y(h.minLat); y++) {
    const t = await pm.getZxy(Z, x, y);
    if (!t?.data) continue;
    let buf = Buffer.from(t.data);
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
    const L = new VectorTile(new Pbf(buf)).layers.building;
    if (!L) continue;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      const name = String(f.properties.name ?? "").trim();
      const cid = String(f.properties.cid ?? "");
      if (!name || !cid || res[cid] || !WING.test(name.normalize("NFKC"))) continue;
      const g = f.toGeoJSON(x, y, Z).geometry as { type: string; coordinates: any };
      const ring: number[][] = g.type === "Polygon" ? g.coordinates[0] : g.type === "MultiPolygon" ? g.coordinates[0][0] : [];
      if (!ring.length) continue;
      res[cid] = [name, +(ring.reduce((s, p) => s + p[0], 0) / ring.length).toFixed(6), +(ring.reduce((s, p) => s + p[1], 0) / ring.length).toFixed(6)];
    }
  }
writeFileSync(out, JSON.stringify(res));
console.log({ wing_named_buildings: Object.keys(res).length });
