/**
 * 小屋の大きさの棟に付いた情報を、階数と測った高さ（PLATEAU）で正しい棟へ結び直す候補を出す（2027-01-01・通信なし）
 *   for i in 0 1 2 3; do npx tsx scripts/focus/small-holders-fit.ts ../re-corp-map-work/opendata/fit-$i.json --part=$i/4 & done; wait
 * 答え合わせ用の行（t:1）も同じ形で出す：名前が地図と同じマンションのそばの小さな棟から始めて、正解の棟に当たるかを見る
 * 判定は small-holders-judge.mjs。手順は docs/効率的な調べ方.md 2.39
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { open } from "node:fs/promises";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { moveNameKey } from "../../src/domain/buildingMoves";
const out = process.argv[2], [pi, pn] = (process.argv.find((a) => a.startsWith("--part="))?.slice(7) ?? "0/1").split("/").map(Number), R = 45, n = 2 ** 14;
type Hint = { building_label: string | null; lng: number | null; lat: number | null; items: { role: string; flags: string[] }[] };
const full = JSON.parse(readFileSync("data/ingest/hints-full.json", "utf8")), H = (full.buildings ?? full.hints ?? full.items) as Record<string, Hint>;
const OWN = /^(developer|general_contractor|owner|designer|property_manager)$/;
// 投資法人の物件は、有価証券報告書の地上の階数も使う（edinet/place.json）
const reit = new Map<string, number | null>(); for (const p of Object.values(JSON.parse(readFileSync("../re-corp-map-work/edinet/place.json", "utf8"))) as { name: string; fl: number | null }[]) if (p.fl) { const k = moveNameKey(p.name); reit.set(k, reit.has(k) && reit.get(k) !== p.fl ? null : p.fl); }
const floorsOf = (h: Hint) => { const c = new Map<number, number>(); for (const i of h.items) for (const f of i.flags) for (const m of f.normalize("NFKC").matchAll(/(?:築・|地上|RC造 ?|鉄骨造 ?|造)(\d{1,2})階/g)) c.set(+m[1], (c.get(+m[1]) ?? 0) + 1); return c.size === 1 ? [...c.keys()][0] : c.size ? null : (reit.get(moveNameKey(h.building_label ?? "")) ?? null); };
const byT = new Map<string, string[]>();
for (const [cid, v] of Object.entries(H)) { if (!/^(?:way|relation)\//.test(cid) || v.lng == null || v.lat == null || !v.building_label || !v.items.some((i) => OWN.test(i.role) && !i.flags.some((f) => f.startsWith("同じ建物の別の部分から")))) continue; // 隣の大きな棟から写した部分は間違いではない
  const t = (v.lat * Math.PI) / 180, k = `${Math.floor(((v.lng + 180) / 360) * n)}/${Math.floor(((1 - Math.asinh(Math.tan(t)) / Math.PI) / 2) * n)}`; (byT.get(k) ?? byT.set(k, []).get(k)!).push(cid); }
// 測った高さ：マスのファイルを、いるときだけ読む
const P = "public/data/plateau/", idx = JSON.parse(readFileSync(P + "index.json", "utf8")), areas = (idx.areas ?? idx) as { key: string; bbox: number[] }[], cache = new Map<string, Record<string, number>>();
const hs = (w: number, s: number, e: number, nn: number) => areas.filter((a) => a.bbox[0] < e && a.bbox[2] > w && a.bbox[1] < nn && a.bbox[3] > s).map((a) => { let c = cache.get(a.key); if (!c) { c = existsSync(`${P}${a.key}.json`) ? JSON.parse(readFileSync(`${P}${a.key}.json`, "utf8")).heights ?? {} : {}; if (cache.size > 40) cache.delete(cache.keys().next().value!); cache.set(a.key, c!); } return c!; });
const fh = await open("../re-corp-map-work/out/japan-buildings.pmtiles", "r"), T = new PMTiles({ getKey: () => "b", getBytes: async (o: number, l: number) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } } as never);
const res: unknown[] = [], lon = (x: number) => (x / n) * 360 - 180, la = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
for (const k of [...byT.keys()].sort().filter((_, i) => i % pn === pi)) {
  const cand = byT.get(k)!; if (!cand.length) continue;
  const [x, y] = k.split("/").map(Number), a = await T.getZxy(14, x, y); if (!a) continue; const L = Object.values(new VectorTile(new Pbf(new Uint8Array(a.data))).layers)[0]; if (!L) continue;
  const lat = (la(y + 0.5) * Math.PI) / 180, mpu = (40075016.7 * Math.cos(lat)) / n / L.extent; type B = { cid: string; p: Record<string, unknown>; ar: number; bb: number[]; edge: boolean }; const B: B[] = [];
  for (let i = 0; i < L.length; i++) { const f = L.feature(i), g = f.loadGeometry(); let s = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const r of g) for (let j = 0; j < r.length; j++) { const p = r[j], q = r[(j + 1) % r.length]; s += p.x * q.y - q.x * p.y; if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; } B.push({ cid: String(f.properties.cid), p: f.properties, ar: (Math.abs(s) / 2) * mpu * mpu, bb: [x0, y0, x1, y1], edge: x0 <= 0 || y0 <= 0 || x1 >= L.extent || y1 >= L.extent }); }
  const M = new Map(B.map((b) => [b.cid, b])), HS = hs(lon(x), la(y + 1), lon(x + 1), la(y)), ht = (c: string) => { for (const h of HS) if (h[c] > 0 && h[c] < 700) return h[c]; return null; };
  const d = (b: B, c: B) => Math.hypot(Math.max(0, c.bb[0] - b.bb[2], b.bb[0] - c.bb[2]), Math.max(0, c.bb[1] - b.bb[3], b.bb[1] - c.bb[3])) * mpu;
  const near = (b: B) => B.filter((c) => c !== b && c.ar >= 60 && d(b, c) <= R).map((c) => [c.cid, Math.round(c.ar), +d(b, c).toFixed(1), ht(c.cid), c.p.levels ?? null, c.p.name ?? null, H[c.cid]?.building_label ?? null, H[c.cid]?.items.length ?? 0, +lon(x + (c.bb[0] + c.bb[2]) / 2 / L.extent).toFixed(6), +la(y + (c.bb[1] + c.bb[3]) / 2 / L.extent).toFixed(6)]);
  for (const c of cand) { const b = M.get(c), h = H[c]; if (!b || b.edge) continue; const F = floorsOf(h);
    if (b.ar <= 50 && !b.p.name) res.push({ t: 0, cid: c, name: h.building_label, F, ar: Math.round(b.ar), h: ht(c), lv: b.p.levels ?? null, near: near(b) });
    else if (F != null && b.ar > 120 && b.p.name && moveNameKey(String(b.p.name)) === moveNameKey(h.building_label!)) { const s = B.filter((o) => o.ar <= 50 && !o.edge && d(b, o) <= 20).sort((p, q) => d(b, p) - d(b, q))[0]; if (s) res.push({ t: 1, cid: c, name: h.building_label, F, start: s.cid, near: near(s) }); const far = B.filter((o) => o.ar <= 50 && !o.edge && d(b, o) > 12 && d(b, o) <= 40); if (far.length) { const q = far[c.length * 7 % far.length]; res.push({ t: 2, cid: c, name: h.building_label, F, start: q.cid, near: near(q) }); } } }
}
writeFileSync(out, JSON.stringify(res)); console.log(pi, "調べる", res.filter((r) => !(r as { t: number }).t).length, "答え合わせ", res.filter((r) => (r as { t: number }).t).length); await fh.close(); process.exit(0);
