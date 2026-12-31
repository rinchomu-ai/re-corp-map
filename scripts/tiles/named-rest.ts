/** 名前はあるのに会社の情報がない建物を書き出す（種類ごとに残りを数えるため）：npx tsx scripts/tiles/named-rest.ts <出力.json> */
import { open } from "node:fs/promises";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
const file = join(import.meta.dirname, "../../../re-corp-map-work/out/japan-buildings.pmtiles");
const have = JSON.parse(readFileSync("public/data/hints/index.json", "utf8")).buildings;
const fh = await open(file, "r");
const pm = new PMTiles({ getKey: () => file, getBytes: async (o: number, l: number) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) as ArrayBuffer }; } });
const h = await pm.getHeader(), Z = h.maxZoom, n = 2 ** Z;
const X = (l: number) => Math.floor(((l + 180) / 360) * n), Y = (l: number) => Math.floor(((1 - Math.asinh(Math.tan((l * Math.PI) / 180)) / Math.PI) / 2) * n);
const [pi, pn] = (process.env.PART ?? "1/1").split("/").map(Number);
const out = new Map<string, unknown[]>(); let all = 0;
for (let x = X(h.minLon); x <= X(h.maxLon); x++) {
  if (x % pn !== pi - 1) continue;
  for (let y = Y(h.maxLat); y <= Y(h.minLat); y++) {
    const t = await pm.getZxy(Z, x, y); if (!t?.data) continue;
    let b = Buffer.from(t.data); if (b[0] === 0x1f && b[1] === 0x8b) b = gunzipSync(b);
    const L = new VectorTile(new Pbf(b)).layers.building; if (!L) continue;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i), p = f.properties; if (!p.name) continue; const cid = String(p.cid); if (out.has(cid)) continue; all++;
      if (have[cid]) continue;
      const [q] = f.loadGeometry(); let a = 0; const c = [1e9, 1e9, -1e9, -1e9];
      for (let k = 0, j = q.length - 1; k < q.length; j = k++) { a += q[j].x * q[k].y - q[k].x * q[j].y; c[0] = Math.min(c[0], q[k].x); c[1] = Math.min(c[1], q[k].y); c[2] = Math.max(c[2], q[k].x); c[3] = Math.max(c[3], q[k].y); }
      const lng = ((x + (c[0] + c[2]) / 2 / L.extent) / n) * 360 - 180, lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + (c[1] + c[3]) / 2 / L.extent)) / n))) * 180) / Math.PI;
      const u = (40075016.686 * Math.cos((lat * Math.PI) / 180)) / n / L.extent;
      out.set(cid, [String(p.name), p.building ?? null, +lng.toFixed(6), +lat.toFixed(6), Math.round((Math.abs(a) / 2) * u * u), p.levels ?? null, p.height ?? null]);
    }
  }
}
await fh.close(); writeFileSync(process.argv[2], JSON.stringify(Object.fromEntries(out))); console.log("名前あり", all, "うち情報なし", out.size);
