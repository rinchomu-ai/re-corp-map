/** 推定の名前（public/data/names/r）のうち、会社の情報がなく位置が手元にない棟の位置を、建物タイルから拾う（2027-01-02・通信なし）
 *   npx tsx scripts/focus/cid-pos.ts 0/3〜2/3 → ../re-corp-map-work/pp/cidpos-0〜2.json（{cid:[経度,緯度]}）→ name-brand-dev.mjs が読む */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
const W = "../re-corp-map-work/", [pi, pn] = process.argv[2].split("/").map(Number), file = W + "out/japan-buildings.pmtiles", J = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const H = J("public/data/hints/index.json").buildings as Record<string, [string, string, number, number]>, n = 2 ** 14, want = new Map<string, Set<string>>();
for (const f of readdirSync("public/data/names/r")) { const m = f.match(/^(\d+)_(\d+)/); if (!m) continue; for (const [c, v] of Object.entries(J("public/data/names/r/" + f) as Record<string, [string, string][]>)) if (!H[c] && String(v[0][1]).startsWith("name:")) { const k = `${m[1]}_${m[2]}`; (want.get(k) ?? want.set(k, new Set()).get(k)!).add(c); } }
const fh = await open(file, "r"), pm = new PMTiles({ getKey: () => file, getBytes: async (o: number, l: number) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) as ArrayBuffer }; } });
const tx = (g: number) => ((g + 180) / 360) * n, ty = (a: number) => { const r = (a * Math.PI) / 180; return ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n; }, out: Record<string, [number, number]> = {}; let i = 0, all = 0;
for (const [k, S] of want) { if (i++ % pn !== pi) continue; all += S.size; const [a, b] = k.split("_").map(Number), lat = a / 4, lng = b / 4;
  for (let x = Math.floor(tx(lng)); x <= Math.floor(tx(lng + 0.25)) && S.size; x++) for (let y = Math.floor(ty(lat + 0.25)); y <= Math.floor(ty(lat)) && S.size; y++) { const t = await pm.getZxy(14, x, y); if (!t) continue; const L = new VectorTile(new Pbf(new Uint8Array(t.data))).layers.building; if (!L) continue;
    for (let j = 0; j < L.length; j++) { const f = L.feature(j), c = String(f.properties.cid); if (!S.has(c)) continue; const r = f.loadGeometry()[0]; let cx = 0, cy = 0; for (const p of r) { cx += p.x; cy += p.y; } const X = (x + cx / r.length / L.extent) / n, Y = (y + cy / r.length / L.extent) / n; out[c] = [+(X * 360 - 180).toFixed(6), +((Math.atan(Math.sinh(Math.PI * (1 - 2 * Y))) * 180) / Math.PI).toFixed(6)]; S.delete(c); } } }
writeFileSync(`${W}pp/cidpos-${pi}.json`, JSON.stringify(out)); console.log(pi, "さがした", all, "見つかった", Object.keys(out).length); process.exit(0);
