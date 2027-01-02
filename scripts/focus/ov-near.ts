/**
 * どの棟にも入らなかった店・会社の地点について、30m以内のいちばん近い棟と2番目の棟を出す（2027-01-03。通信なし。docs/効率的な調べ方.md 2.89）
 *   npx tsx scripts/focus/ov-near.ts --part=0/3（地図の棟）／ --part=0/2 --3d（国の3Dデータだけの棟）→ ov/near-….ndjson [点の番号, [[cid, 名前, 種類, ㎡, 距離m] 最大2つ]]。40㎡未満の棟は数えない
 */
import { createReadStream, createWriteStream, readdirSync, readFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { createInterface } from "node:readline";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
const [pi, pn] = (process.argv.find((a) => a.startsWith("--part="))?.slice(7) ?? "0/1").split("/").map(Number), D3 = process.argv.includes("--3d"), W = "../re-corp-map-work/" + (process.env.OVDIR ?? "ov") + "/", R = 30;
type B = [string, string, string, number, number]; type P = { i: number; x: number; y: number; b: B[] };
const hit = new Set<number>(); for (const f of ["hit-0", "hit-1", "hit-2", "hit3d-0", "hit3d-1"]) for await (const l of createInterface({ input: createReadStream(`${W}${f}.ndjson`) })) hit.add(+l.slice(1, l.indexOf(",")));
const n = 2 ** 14, E = 4096, T = new Map<string, P[]>(), C = 400, G = new Map<number, P[]>(); let all = 0;
for await (const l of createInterface({ input: createReadStream(W + "pts.ndjson") })) { const m = /^\{"i":(\d+),"x":([\d.]+),"y":([\d.]+)/.exec(l); if (!m || hit.has(+m[1])) continue; const X = +m[2], Y = +m[3];
  if (D3) { const k = Math.floor(X * C) * 100000 + Math.floor(Y * C); (G.get(k) ?? G.set(k, []).get(k)!).push({ i: +m[1], x: X, y: Y, b: [] }); all++; continue; }
  const r = (Y * Math.PI) / 180, fx = ((X + 180) / 360) * n, fy = ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n, tx = Math.floor(fx), ty = Math.floor(fy); if (tx % pn !== pi) continue; const k = `${tx}/${ty}`; (T.get(k) ?? T.set(k, []).get(k)!).push({ i: +m[1], x: (fx - tx) * E, y: (fy - ty) * E, b: [] }); all++; }
const add = (p: P, b: B) => { if (p.b.some((z) => z[0] === b[0])) { const z = p.b.find((q) => q[0] === b[0])!; if (b[4] < z[4]) z[4] = b[4]; } else p.b.push(b); p.b.sort((a, c) => a[4] - c[4]); if (p.b.length > 2) p.b.length = 2; };
const dist = (px: number, py: number, r: [number, number][], kx: number, ky: number) => { let d = 1e9; for (let i = 0; i < r.length - 1; i++) { const ax = (r[i][0] - px) * kx, ay = (r[i][1] - py) * ky, bx = (r[i + 1][0] - px) * kx, by = (r[i + 1][1] - py) * ky, dx = bx - ax, dy = by - ay, q = dx * dx + dy * dy, t = q ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / q)) : 0; d = Math.min(d, Math.hypot(ax + t * dx, ay + t * dy)); } return d; };
const area = (r: [number, number][], kx: number, ky: number) => { let a = 0; for (let i = 0; i < r.length - 1; i++) a += (r[i][0] - r[0][0]) * (r[i + 1][1] - r[0][1]) - (r[i + 1][0] - r[0][0]) * (r[i][1] - r[0][1]); return Math.abs(a / 2) * kx * ky; };
const o = createWriteStream(`${W}near-${D3 ? "3d-" : ""}${pi}.ndjson`); let ok = 0; const out = (p: P) => { if (p.b.length) { ok++; o.write(JSON.stringify([p.i, p.b.map((z) => [z[0], z[1], z[2], z[3], +z[4].toFixed(1)])]) + "\n"); } };
if (D3) { for (const f of readdirSync("public/data/plateau").filter((f) => f.endsWith("-extra.geojson")).filter((_, i) => i % pn === pi)) for (const b of (JSON.parse(readFileSync("public/data/plateau/" + f, "utf8")) as { features: { properties: { id: string }; geometry: { type: string; coordinates: number[][][] | number[][][][] } }[] }).features) {
    const r = (b.geometry.type === "Polygon" ? b.geometry.coordinates[0] : b.geometry.coordinates[0][0]) as [number, number][]; if (!r?.length) continue; let x0 = 999, x1 = 0, y0 = 999, y1 = 0; for (const [x, y] of r) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } const ky = 110950, kx = 111320 * Math.cos((y0 * Math.PI) / 180), mx = R / kx, my = R / ky; let A = -1;
    for (let X = Math.floor((x0 - mx) * C); X <= Math.floor((x1 + mx) * C); X++) for (let Y = Math.floor((y0 - my) * C); Y <= Math.floor((y1 + my) * C); Y++) for (const p of G.get(X * 100000 + Y) ?? []) { if (p.x < x0 - mx || p.x > x1 + mx || p.y < y0 - my || p.y > y1 + my) continue; if (A < 0) A = area(r, kx, ky); if (A < 40) break; const d = dist(p.x, p.y, r, kx, ky); if (d <= R) add(p, ["plateau/" + b.properties.id, "", "yes", Math.round(A), d]); } }
  for (const a of G.values()) a.forEach(out);
} else { const file = "../re-corp-map-work/out/japan-buildings.pmtiles", fh = await open(file, "r"), pm = new PMTiles({ getKey: () => file, getBytes: async (q: number, l: number) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, q); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) as ArrayBuffer }; } });
  for (const [k, ps] of T) { const [x, y] = k.split("/").map(Number), t = await pm.getZxy(14, x, y), L = t && new VectorTile(new Pbf(new Uint8Array(t.data))).layers.building; if (!L) continue; const u = (40075016.7 * Math.cos(Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))))) / n / E, m = R / u, S = 128, g = new Map<number, P[]>(); for (const p of ps) { const c = Math.floor(p.x / S) * 64 + Math.floor(p.y / S); (g.get(c) ?? g.set(c, []).get(c)!).push(p); }
    for (let i = 0; i < L.length; i++) { const f = L.feature(i), b = f.bbox!(); let r: [number, number][] | null = null, A = 0; for (let cx = Math.max(0, Math.floor((b[0] - m) / S)); cx <= Math.min(31, Math.floor((b[2] + m) / S)); cx++) for (let cy = Math.max(0, Math.floor((b[1] - m) / S)); cy <= Math.min(31, Math.floor((b[3] + m) / S)); cy++) for (const p of g.get(cx * 64 + cy) ?? []) { if (p.x < b[0] - m || p.x > b[2] + m || p.y < b[1] - m || p.y > b[3] + m) continue; if (!r) { r = f.loadGeometry()[0].map((q) => [q.x, q.y] as [number, number]); r.push(r[0]); A = area(r, u, u); } if (A < 40) break; const d = dist(p.x, p.y, r, u, u), q = f.properties; if (d <= R) add(p, [String(q.cid), String(q.name ?? ""), String(q.building ?? ""), Math.round(A), d]); } }
    ps.forEach(out); } await fh.close(); }
o.end(); console.log({ part: pi, D3, 点: all, 近くに棟あり: ok });
