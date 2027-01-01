/**
 * 小屋・物置の大きさなのに会社の情報が付いている棟と、そのまわりの「情報のない大きな棟」を出す（2027-01-01・通信なし）
 *   npx tsx scripts/focus/small-holders.ts <出力.json> --part=0/4
 * 所在地の点から近いだけで付けた資料の、付け間違い探し。手順は docs/効率的な調べ方.md 2.39
 * 出力：[cid, 名前, ㎡, 階数, 会社の数, [[近くの棟, ㎡, 離れ(m), 階数, 名前, 情報の数], …]]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
const out = process.argv[2], [pi, pn] = (process.argv.find((a) => a.startsWith("--part="))?.slice(7) ?? "0/1").split("/").map(Number), MAX = 50, BIG = 120, R = 35;
const H = JSON.parse(readFileSync(process.env.HINTS ?? "public/data/hints/index.json", "utf8")).buildings as Record<string, [string | null, unknown, number, number, unknown[]]>, n = 2 ** 14;
const byT = new Map<string, string[]>();
for (const [cid, v] of Object.entries(H)) { if (!/^(?:way|relation)\//.test(cid) || v[2] == null || !v[0]) continue; const t = (v[3] * Math.PI) / 180, k = `${Math.floor(((v[2] + 180) / 360) * n)}/${Math.floor(((1 - Math.asinh(Math.tan(t)) / Math.PI) / 2) * n)}`; (byT.get(k) ?? byT.set(k, []).get(k)!).push(cid); }
const fh = await open("../re-corp-map-work/out/japan-buildings.pmtiles", "r"), T = new PMTiles({ getKey: () => "b", getBytes: async (o: number, l: number) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } } as never);
const res: unknown[] = []; let hinted = 0, tiny = 0;
for (const k of [...byT.keys()].sort().filter((_, i) => i % pn === pi)) {
  const [x, y] = k.split("/").map(Number), a = await T.getZxy(14, x, y); if (!a) continue; const L = Object.values(new VectorTile(new Pbf(new Uint8Array(a.data))).layers)[0]; if (!L) continue;
  const want = new Set(byT.get(k)), lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))), mpu = (40075016.7 * Math.cos(lat)) / n / L.extent, B: { cid: string; p: Record<string, unknown>; ar: number; bb: number[]; edge: boolean }[] = [];
  for (let i = 0; i < L.length; i++) { const f = L.feature(i), g = f.loadGeometry(); let s = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const r of g) for (let j = 0; j < r.length; j++) { const p = r[j], q = r[(j + 1) % r.length]; s += p.x * q.y - q.x * p.y; if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; } B.push({ cid: String(f.properties.cid), p: f.properties, ar: (Math.abs(s) / 2) * mpu * mpu, bb: [x0, y0, x1, y1], edge: x0 <= 0 || y0 <= 0 || x1 >= L.extent || y1 >= L.extent }); }
  for (const b of B) { if (!want.has(b.cid)) continue; hinted++; if (b.ar > MAX || b.edge || b.p.name) continue; tiny++;
    const d = (c: (typeof B)[0]) => Math.hypot(Math.max(0, c.bb[0] - b.bb[2], b.bb[0] - c.bb[2]), Math.max(0, c.bb[1] - b.bb[3], b.bb[1] - c.bb[3])) * mpu;
    const nb = B.filter((c) => c !== b && c.ar >= BIG && d(c) <= R).map((c) => [c.cid, Math.round(c.ar), Math.round(d(c)), c.p.levels ?? null, c.p.name ?? null, H[c.cid]?.[4].length ?? 0] as const).sort((p, q) => p[2] - q[2]).slice(0, 6); const cen = H[b.cid];
    res.push([b.cid, cen[0], Math.round(b.ar), b.p.levels ?? null, cen[4].length, nb, cen[2], cen[3]]); }
}
writeFileSync(out, JSON.stringify(res)); console.log("情報のある棟", hinted, "50㎡以下で名前が地図にない", tiny); await fh.close();
