/**
 * Overture Maps の店・会社の点（places）が、地図のどの建物の中にあるかを調べる（2027-01-03・通信なし。docs/効率的な調べ方.md 2.74）
 *   npx tsx scripts/focus/ov-find.ts <点.ndjson> <出力.ndjson> --part=0/3
 * 点は1行1件 {i,x,y,…}。出力は [点の番号, 建物cid, 建物名, 種類, 面積㎡, 階数]。タイルごとにまとめて1回だけ読む
 */
import { createReadStream, createWriteStream } from "node:fs";
import { open } from "node:fs/promises";
import { createInterface } from "node:readline";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
const [inp, outp] = process.argv.slice(2), [pi, pn] = (process.argv.find((a) => a.startsWith("--part="))?.slice(7) ?? "0/1").split("/").map(Number), file = "../re-corp-map-work/out/japan-buildings.pmtiles";
const fh = await open(file, "r"), pm = new PMTiles({ getKey: () => file, getBytes: async (o: number, l: number) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) as ArrayBuffer }; } });
const n = 2 ** 14, E = 4096, T = new Map<string, [number, number, number][]>();
for await (const l of createInterface({ input: createReadStream(inp) })) { const q = JSON.parse(l) as { i: number; x: number; y: number }, r = (q.y * Math.PI) / 180, fx = ((q.x + 180) / 360) * n, fy = ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n, tx = Math.floor(fx), ty = Math.floor(fy); if (tx % pn !== pi) continue; const k = `${tx}/${ty}`; (T.get(k) ?? T.set(k, []).get(k)!).push([q.i, (fx - tx) * E, (fy - ty) * E]); }
const w = createWriteStream(outp); let all = 0, hit = 0;
for (const [k, ps] of T) { all += ps.length; const [x, y] = k.split("/").map(Number), t = await pm.getZxy(14, x, y), L = t && new VectorTile(new Pbf(new Uint8Array(t.data))).layers.building; if (!L) continue;
  const S = 128, g = new Map<number, [number, number, number][]>(); for (const p of ps) { const c = Math.floor(p[1] / S) * 64 + Math.floor(p[2] / S); (g.get(c) ?? g.set(c, []).get(c)!).push(p); }
  const mpu = (40075016.7 * Math.cos(Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))))) / n / E;
  for (let i = 0; i < L.length; i++) { const f = L.feature(i), b = f.bbox!(), rings = (() => { let r: ReturnType<typeof f.loadGeometry> | null = null; return () => (r ??= f.loadGeometry()); })();
    for (let cx = Math.max(0, Math.floor(b[0] / S)); cx <= Math.min(31, Math.floor(b[2] / S)); cx++) for (let cy = Math.max(0, Math.floor(b[1] / S)); cy <= Math.min(31, Math.floor(b[3] / S)); cy++) for (const p of g.get(cx * 64 + cy) ?? []) { if (p[1] < b[0] || p[1] > b[2] || p[2] < b[1] || p[2] > b[3]) continue; let ins = false; for (const r of rings()) for (let a = 0, j = r.length - 1; a < r.length; j = a++) if (r[a].y > p[2] !== r[j].y > p[2] && p[1] < ((r[j].x - r[a].x) * (p[2] - r[a].y)) / (r[j].y - r[a].y) + r[a].x) ins = !ins; if (!ins) continue;
      let A = 0; for (const r of rings()) r.forEach((u, j) => { const v = r[(j + 1) % r.length]; A += u.x * v.y - v.x * u.y; }); hit++; const q = f.properties; w.write(JSON.stringify([p[0], q.cid, q.name ?? "", q.building ?? "", Math.round(Math.abs(A / 2) * mpu * mpu), q.levels ?? null]) + "\n"); } } }
w.end(); await fh.close(); console.log("点", all, "建物の中", hit, "タイル", T.size);
