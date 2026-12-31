/**
 * 建物 → 住所（丁目・番・号）。アドレス・ベース・レジストリの住居番号の点（玄関前の道路側）から求める
 *   npx tsx scripts/focus/addr-from-abr.ts <都道府県番号> <対象.json {cid:[lng,lat]}> <出力.json>
 * 号の点ごとに一番近い建物を決め、建物ごとに、自分を一番近いとする点のうち最も近いものを住所とする
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { open } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
const W = join(import.meta.dirname, "..", "..", "..", "re-corp-map-work"), N = 2 ** 14;
const [pref, tgtF, outF] = process.argv.slice(2);
const tgt: Record<string, [number, number]> = JSON.parse(readFileSync(tgtF, "utf8"));
const fxy = (lng: number, lat: number) => { const r = (lat * Math.PI) / 180; return [((lng + 180) / 360) * N, ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * N]; };
/** zip の中の1つ目の CSV を1行ずつ */
function* lines(f: string) {
  const z = readFileSync(f); let e = z.length - 22; while (z.readUInt32LE(e) !== 0x06054b50) e--;
  const p = z.readUInt32LE(e + 16), cs = z.readUInt32LE(p + 20), o = z.readUInt32LE(p + 42), s = o + 30 + z.readUInt16LE(o + 26) + z.readUInt16LE(o + 28);
  const b = inflateRawSync(z.subarray(s, s + cs), { maxOutputLength: 1.5e9 });
  for (let i = 0; i < b.length;) { let q = Math.min(i + (1 << 26), b.length); if (q < b.length) q = b.lastIndexOf(10, q) + 1; yield* b.toString("utf8", i, q).split("\n"); i = q; }
}
const tiles = new Map<string, { t: string[]; p: [number, number, string][] }>();
for (const [cid, [x, y]] of Object.entries(tgt)) { const [a, b] = fxy(x, y); const k = `${Math.floor(a)}/${Math.floor(b)}`; (tiles.get(k) ?? tiles.set(k, { t: [], p: [] }).get(k)!).t.push(cid); }
const need = new Set<string>();
for (const l of lines(join(W, `opendata/abr/mt_rsdtdsp_rsdt_pos-${pref}.zip`))) {
  const c = l.split(",", 9); if (!+c[7]) continue;
  const [a, b] = fxy(+c[7], +c[8]), T = tiles.get(`${Math.floor(a)}/${Math.floor(b)}`); if (!T) continue;
  const id = c.slice(0, 5).join(); need.add(id); T.p.push([a, b, id]);
}
const name = new Map<string, string>();
for (const l of lines(join(W, `opendata/abr/mt_rsdtdsp_rsdt-${pref}.zip`))) { const c = l.split(","); const id = c.slice(0, 5).join(); if (need.has(id)) name.set(id, [c[5] + c[6], c[7] + c[8].normalize("NFKC") + c[9], c[11], c[12] + (c[13] ? "-" + c[13] : "")].join("|")); }
const fh = await open(join(W, "out/japan-buildings.pmtiles"), "r");
const pm = new PMTiles({ getKey: () => "japan", getBytes: async (o: number, l: number) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) as ArrayBuffer }; } });
const out: Record<string, { a: string; d: number; n: number; blk: number; d2: number }> = {};
for (const [k, T] of tiles) {
  if (!T.p.length) continue;
  const [tx, ty] = k.split("/").map(Number), r = await pm.getZxy(14, tx, ty);
  const L = r ? new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building : null; if (!L) continue;
  const E = L.extent, u = (40075016.686 * Math.cos(Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + 0.5)) / N))))) / N / E, C = 100;
  const B: { cid: string; g: { x: number; y: number }[][]; b: number[] }[] = [], grid = new Map<number, number[]>();
  for (let i = 0; i < L.length; i++) {
    const f = L.feature(i), g = f.loadGeometry(), b = [1e9, 1e9, -1e9, -1e9];
    for (const q of g) for (const p of q) { b[0] = Math.min(b[0], p.x); b[1] = Math.min(b[1], p.y); b[2] = Math.max(b[2], p.x); b[3] = Math.max(b[3], p.y); }
    B.push({ cid: String(f.properties.cid), g, b });
    for (let x = Math.floor(b[0] / C) - 1; x <= Math.floor(b[2] / C) + 1; x++) for (let y = Math.floor(b[1] / C) - 1; y <= Math.floor(b[3] / C) + 1; y++) { const q = x * 1000 + y; (grid.get(q) ?? grid.set(q, []).get(q)!).push(i); }
  }
  const got = new Map<string, { id: string; d: number; d2: number }[]>();
  for (const [a, b, id] of T.p) {
    const px = (a - tx) * E, py = (b - ty) * E; let best = "", d1 = Infinity, d2 = Infinity;
    for (const i of grid.get(Math.floor(px / C) * 1000 + Math.floor(py / C)) ?? []) {
      const z = B[i]; const bd = Math.hypot(Math.max(z.b[0] - px, 0, px - z.b[2]), Math.max(z.b[1] - py, 0, py - z.b[3])); if (bd > d2) continue;
      let ins = false, d = Infinity;
      for (const g of z.g) for (let m = 0, j = g.length - 1; m < g.length; j = m++) {
        const A = g[m], Q = g[j]; if (A.y > py !== Q.y > py && px < ((Q.x - A.x) * (py - A.y)) / (Q.y - A.y) + A.x) ins = !ins;
        const vx = Q.x - A.x, vy = Q.y - A.y, t = Math.max(0, Math.min(1, ((px - A.x) * vx + (py - A.y) * vy) / (vx * vx + vy * vy || 1))); d = Math.min(d, Math.hypot(A.x + t * vx - px, A.y + t * vy - py));
      }
      if (ins) d = 0; if (z.cid === best) { d1 = Math.min(d1, d); continue; }
      if (d < d1) { d2 = d1; d1 = d; best = z.cid; } else if (d < d2) d2 = d;
    }
    if (best) (got.get(best) ?? got.set(best, []).get(best)!).push({ id, d: d1 * u, d2: d2 * u });
  }
  for (const cid of T.t) {
    const G = got.get(cid); if (!G) continue; G.sort((a, b) => a.d - b.d);
    out[cid] = { a: name.get(G[0].id) ?? "", d: +G[0].d.toFixed(1), n: new Set(G.map((g) => g.id)).size, blk: new Set(G.map((g) => (name.get(g.id) ?? "").split("|").slice(0, 3).join("|"))).size, d2: +Math.min(G[0].d2, 99).toFixed(1) };
  }
}
await fh.close(); writeFileSync(outF, JSON.stringify(out)); console.log(pref, "対象", Object.keys(tgt).length, "住所が付いた", Object.keys(out).length);
