/**
 * 名前のある点（店・事務所・公共施設）が、どの建物の中にあるかを調べる（2027-01-01・通信なし）
 *   npx tsx scripts/focus/point-find.ts <出力.json> --part=0/3   （経度の列で分けて同時に動かす）
 * 入力：../re-corp-map-work/out/japan-points.pmtiles（scripts/tiles/japan-points.yml）
 * 出力：{ 点の番号: [名前, 種類, 経度, 緯度, 45（面積不明の代わり。大きさで見分ける店名は決めない）, null, null, 建物cid, 建物名, operator, brand] }（先頭7つは name-rules.ts の入力と同じ形）
 */
import { writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { TileLocator } from "../lib/locate";
const out = process.argv[2], [pi, pn] = (process.argv.find((a) => a.startsWith("--part="))?.slice(7) ?? "0/1").split("/").map(Number);
const fd = await open("../re-corp-map-work/out/japan-points.pmtiles", "r");
const pm = new PMTiles({ getKey: () => "pt", getBytes: async (o: number, l: number) => { const b = Buffer.alloc(l); const { bytesRead } = await fd.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + bytesRead) as ArrayBuffer }; } });
const tiles = await TileLocator.open("../re-corp-map-work/out/japan-buildings.pmtiles");
const h = await pm.getHeader(), Z = 14, n = 2 ** Z;
const tx = (l: number) => Math.floor(((l + 180) / 360) * n), ty = (l: number) => Math.floor(((1 - Math.asinh(Math.tan((l * Math.PI) / 180)) / Math.PI) / 2) * n);
const res: Record<string, unknown[]> = {}; let all = 0;
const SKIP = /vending|bicycle|parcel_locker|parking|^atm$|charging|post_box|telephone|car_sharing|ticket|lottery|toilets|bench|shelter|drinking|fountain|waste|grave|place_of_worship|shrine|taxi|fuel_pump|clock|^bbq/;
for (let x = tx(h.minLon); x <= tx(h.maxLon); x++) if (x % pn === pi) for (let y = ty(h.maxLat); y <= ty(h.minLat); y++) {
  const t = await pm.getZxy(Z, x, y); if (!t) continue;
  const L = new VectorTile(new Pbf(new Uint8Array(t.data))).layers.pt; if (!L) continue;
  for (let i = 0; i < L.length; i++) {
    const f = L.feature(i), q = f.properties, g = f.loadGeometry()[0][0]; if (g.x < 0 || g.y < 0 || g.x >= L.extent || g.y >= L.extent) continue;
    const kind = String(q.amenity ?? q.shop ?? q.office ?? "他"); if (!q.name || SKIP.test(kind)) continue; all++;
    const lng = +(((x + g.x / L.extent) / n) * 360 - 180).toFixed(6), lat = +((Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + g.y / L.extent)) / n))) * 180) / Math.PI).toFixed(6);
    const b = await tiles.at(lng, lat, 0); if (!b?.exact || !b.cid) continue;
    res[String(q.pid)] = [q.name, kind, lng, lat, 45, null, null, b.cid, b.name ?? "", q.operator ?? "", q.brand ?? ""];
  }
}
await tiles.close(); await fd.close(); writeFileSync(out, JSON.stringify(res)); console.log("点", all, "建物の中", Object.keys(res).length); process.exit(0);
