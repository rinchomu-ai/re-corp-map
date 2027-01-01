/** たくさんの点のまわりの建物を、タイルを1回だけ読んで集める（TileLocator.near の速い版。2027-01-02）。返す形は [cid, 名前, 階数, 高さ, 測った階数, 面積, 距離m, 種類] */
import { existsSync, readFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
export type Near = [string, string | null, number | null, number | null, number | null, number, number, string | null];
interface B { cid: string; x0: number; y0: number; x1: number; y1: number; rings: { x: number; y: number }[][]; name: string | null; levels: number | null; height: number | null; kind: string | null; area: number }
export async function fastNear(file: string, pts: { i: number; lng: number; lat: number }[], radiusM: number): Promise<Map<number, Near[]>> {
  const fh = await open(file, "r"), pm = new PMTiles({ getKey: () => file, getBytes: async (o: number, l: number) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) as ArrayBuffer }; } }), n = 2 ** 14, E = 4096;
  const P = pts.map((p) => { const r = (p.lat * Math.PI) / 180; return { ...p, fx: ((p.lng + 180) / 360) * n, fy: ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n, mpu: (40075016.7 * Math.cos(r)) / n / E }; }).sort((a, b) => Math.floor(a.fx) - Math.floor(b.fx) || a.fy - b.fy);
  const cache = new Map<string, B[]>(), load = async (x: number, y: number, mpu: number) => { const k = `${x}/${y}`, c = cache.get(k); if (c) return c; if (cache.size > 60) cache.delete(cache.keys().next().value!); const t = await pm.getZxy(14, x, y), L = t ? new VectorTile(new Pbf(new Uint8Array(t.data))).layers.building : null, out: B[] = [];
    for (let i = 0; L && i < L.length; i++) { const f = L.feature(i), rings = f.loadGeometry(), q = f.properties; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, a = 0; for (const r of rings) { let s = 0; r.forEach((p, j) => { const z = r[(j + 1) % r.length]; s += p.x * z.y - z.x * p.y; x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }); a += s / 2; }
      out.push({ cid: String(q.cid), x0, y0, x1, y1, rings, name: (q.name as string) ?? null, levels: typeof q.levels === "number" ? q.levels : null, height: typeof q.height === "number" ? q.height : null, kind: typeof q.building === "string" ? q.building : null, area: Math.abs(a) * mpu * mpu }); }
    cache.set(k, out); return out; };
  const PL = "public/data/plateau/", J = (f: string) => JSON.parse(readFileSync(f, "utf8")), areas = J(PL + "index.json").areas as { key: string; bbox: number[] }[], pc = new Map<string, { heights?: Record<string, number>; floors?: Record<string, [number, number]> }>(), res = new Map<number, Near[]>();
  for (const p of P) { const r = radiusM / p.mpu, hit = new Map<string, { b: B; d: number; area: number }>(), tx = Math.floor(p.fx), ty = Math.floor(p.fy);
    for (let x = Math.floor(p.fx - r / E); x <= Math.floor(p.fx + r / E); x++) for (let y = Math.floor(p.fy - r / E); y <= Math.floor(p.fy + r / E); y++) { const px = (p.fx - x) * E, py = (p.fy - y) * E;
      for (const b of await load(x, y, p.mpu)) { if (b.x0 - r > px || b.x1 + r < px || b.y0 - r > py || b.y1 + r < py) continue; let inside = false, d = Infinity; for (const g of b.rings) for (let i = 0, j = g.length - 1; i < g.length; j = i++) { const a = g[i], c = g[j]; if (a.y > py !== c.y > py && px < ((c.x - a.x) * (py - a.y)) / (c.y - a.y) + a.x) inside = !inside; const vx = c.x - a.x, vy = c.y - a.y, t = Math.max(0, Math.min(1, ((px - a.x) * vx + (py - a.y) * vy) / (vx * vx + vy * vy || 1))); d = Math.min(d, Math.hypot(a.x + t * vx - px, a.y + t * vy - py)); }
        if (inside) d = 0; if (d > r) continue; const c = hit.get(b.cid); if (!c) hit.set(b.cid, { b, d, area: b.area }); else { c.d = Math.min(c.d, d); c.area = Math.max(c.area, b.area); } } } void tx; void ty;
    const F = areas.filter((a) => a.bbox[0] - 0.002 < p.lng && a.bbox[2] + 0.002 > p.lng && a.bbox[1] - 0.002 < p.lat && a.bbox[3] + 0.002 > p.lat).map((a) => { let c = pc.get(a.key); if (!c) { if (pc.size > 25) pc.delete(pc.keys().next().value!); c = existsSync(`${PL}${a.key}.json`) ? J(`${PL}${a.key}.json`) : {}; pc.set(a.key, c!); } return c!; });
    res.set(p.i, [...hit.values()].filter((h) => !/garage|roof|shed|carport|hut/.test(h.b.kind ?? "")).sort((a, b) => a.d - b.d || b.area - a.area).slice(0, 25).map(({ b, d, area }) => { let m: number | null = null, f: number | null = null; for (const q of F) { const v = q.heights?.[b.cid]; if (v && v > 0 && v < 700) m = v; const g = q.floors?.[b.cid]?.[0]; if (g) f = g; } return [b.cid, b.name, b.levels, m ?? b.height, f, Math.round(area), +(d * p.mpu).toFixed(1), b.kind]; })); }
  await fh.close(); return res;
}
