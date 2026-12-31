/**
 * 会社情報のない「名前のある建物」が、どの敷地（大学・病院・工場・団地など）の中にあるかを調べる（2027-01-01・通信なし）
 *   npx tsx scripts/focus/site-find.ts <japan-sites.pmtiles> <出力.json> <nr1.json> <nr2.json> <nr3.json>
 * 答え合わせのため、会社情報のある建物（名前つき）も同じように調べる
 */
import { readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
const [file, out, ...nr] = process.argv.slice(2);
const J = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const H = J("public/data/hints/index.json").buildings as Record<string, [string, string, number, number, number[][]]>;
type P = { cid: string; name: string; lng: number; lat: number; has: boolean };
const pts: P[] = [];
for (const [cid, v] of Object.entries(H)) if (v[0] && v[2] != null) pts.push({ cid, name: v[0], lng: v[2], lat: v[3], has: true });
for (const f of nr) for (const [cid, v] of Object.entries(J(f)) as [string, [string, string, number, number]][]) if (!H[cid]) pts.push({ cid, name: v[0], lng: v[2], lat: v[3], has: false });
const n = 2 ** 14, by = new Map<string, (P & { px: number; py: number })[]>();
for (const p of pts) { const fx = ((p.lng + 180) / 360) * n, r = (p.lat * Math.PI) / 180, fy = ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n; const tx = Math.floor(fx), ty = Math.floor(fy), k = `${tx}/${ty}`; (by.get(k) ?? by.set(k, []).get(k)!).push({ ...p, px: fx - tx, py: fy - ty }); }
const fh = await open(file, "r");
const pm = new PMTiles({ getKey: () => file, getBytes: async (o, l) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } });
const inside = (x: number, y: number, rings: { x: number; y: number }[][]) => { let c = false; for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i].y > y !== r[j].y > y && x < ((r[j].x - r[i].x) * (y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) c = !c; return c; };
const res: unknown[] = []; const sites = new Set<string>();
for (const [k, ps] of by) {
  const [x, y] = k.split("/").map(Number), r = await pm.getZxy(14, x, y); if (!r) continue;
  const L = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.site; if (!L) continue;
  for (let i = 0; i < L.length; i++) { const f = L.feature(i), a = f.properties; if (!a.name && !a.operator && !a.owner) continue; const g = f.loadGeometry(), e = L.extent;
    for (const p of ps) if (inside(p.px * e, p.py * e, g)) { sites.add(String(a.sid)); res.push([p.cid, p.name, p.has ? 1 : 0, p.lng, p.lat, a]); } }
}
await fh.close(); writeFileSync(out, JSON.stringify(res)); console.log("建物", pts.length, "敷地の中", new Set(res.map((r) => (r as string[])[0])).size, "敷地", sites.size);
