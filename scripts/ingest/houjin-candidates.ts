/**
 * 法人の本店住所の点のまわり30mの建物を、住所ごとに全部書き出す（scripts/ingest/houjin-match.ts の材料。検索はしない）
 *   PICKED=<houjin-names.ts の出力> SHARD=0/4 npx tsx scripts/ingest/houjin-candidates.ts
 * タイル1枚を1回だけ開き、そのタイルに点がある住所をまとめて調べる。SHARD で4本に分けて並べられる（約1分）
 * 出力: ../re-corp-map-work/houjin-names/cand-<n>.json  [[住所の番号, [[cid, 名前|0, 階|0, 高さ|0, タップ可, 距離m, 面積m2, 経度, 緯度], …]], …]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { isTappableCandidate } from "../../src/domain/candidateRules";

const WORK = join(import.meta.dirname, "../../../re-corp-map-work");
const HN = join(WORK, "houjin-names");
const [SH, OF] = (process.env.SHARD ?? "0/1").split("/").map(Number);
const picked = JSON.parse(readFileSync(process.env.PICKED ?? join(HN, "picked.json"), "utf8")) as { addr: string }[];
const geo: Record<string, [number, number, string] | null> = {};
for (const f of ["geocode.json", "geocode-other1.json", "geocode-other2.json", "geocode-other3.json"]) Object.assign(geo, JSON.parse(readFileSync(join(HN, f), "utf8")));

const N = 2 ** 14, R = 30;
type P = { i: number; fx: number; fy: number; lat: number };
const byTile = new Map<string, P[]>();
let noGeo = 0, ban = 0;
picked.forEach((p, i) => {
  const g = geo[p.addr];
  if (!g) return void noGeo++;
  if (!/号$/.test(g[2])) return void ban++;
  const fx = ((g[0] + 180) / 360) * N, fy = ((1 - Math.asinh(Math.tan((g[1] * Math.PI) / 180)) / Math.PI) / 2) * N;
  const k = `${Math.floor(fx)}/${Math.floor(fy)}`;
  (byTile.get(k) ?? byTile.set(k, []).get(k)!).push({ i, fx, fy, lat: g[1] });
});
const TILES = join(WORK, "out/japan-buildings.pmtiles");
const fh = await open(TILES, "r");
const source: Source = {
  getKey: () => TILES,
  getBytes: async (o, l) => {
    const b = Buffer.alloc(l);
    await fh.read(b, 0, l, o);
    return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) };
  },
};
const pm = new PMTiles(source);
type F = { cid: string; name: string | 0; lv: number; h: number; tap: 0 | 1; rings: { x: number; y: number }[][]; bb: number[]; area: number; lng: number; lat: number };
const cache = new Map<string, F[]>();
async function tile(x: number, y: number): Promise<F[]> {
  const k = `${x}/${y}`;
  const hit = cache.get(k);
  if (hit) return hit;
  const r = await pm.getZxy(14, x, y);
  const L = r ? new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building : null;
  const out: F[] = [];
  if (L)
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i), rings = f.loadGeometry(), p = f.properties as Record<string, unknown>;
      if (!rings[0]?.length) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, a2 = 0;
      for (const ring of rings)
        for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
          const A = ring[a], B = ring[b];
          x0 = Math.min(x0, A.x); y0 = Math.min(y0, A.y); x1 = Math.max(x1, A.x); y1 = Math.max(y1, A.y);
          a2 += B.x * A.y - A.x * B.y;
        }
      const s = (v: unknown) => (typeof v === "string" ? v : null), n = (v: unknown) => (typeof v === "number" ? v : null);
      const tags = { building: s(p.building), name: s(p.name), height: n(p.height), levels: n(p.levels) };
      const q = rings[0][0], e = L.extent;
      out.push({ cid: String(p.cid ?? f.id), name: tags.name ?? 0, lv: tags.levels ?? 0, h: tags.height ?? 0, tap: isTappableCandidate(tags) ? 1 : 0, rings, bb: [x0, y0, x1, y1], area: Math.abs(a2 / 2) / (e * e), lng: ((x + q.x / e) / N) * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + q.y / e)) / N))) * 180) / Math.PI });
    }
  if (cache.size > 400) cache.clear();
  cache.set(k, out);
  return out;
}
const E = 4096;
const res: unknown[] = [];
const keys = [...byTile.keys()].sort();
const from = Math.floor((keys.length * SH) / OF), to = Math.floor((keys.length * (SH + 1)) / OF);
for (const k of keys.slice(from, to)) {
  const [tx, ty] = k.split("/").map(Number);
  for (const p of byTile.get(k)!) {
    const T = (40075016.7 * Math.cos((p.lat * Math.PI) / 180)) / N, mPer = T / E, r = R / mPer;
    const got = new Map<string, unknown[]>();
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const px = (p.fx - tx - dx) * E, py = (p.fy - ty - dy) * E;
        if (px < -r || py < -r || px > E + r || py > E + r) continue;
        for (const f of await tile(tx + dx, ty + dy)) {
          if (px < f.bb[0] - r || px > f.bb[2] + r || py < f.bb[1] - r || py > f.bb[3] + r) continue;
          let inside = false, d = Infinity;
          for (const ring of f.rings)
            for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
              const A = ring[a], B = ring[b];
              if (A.y > py !== B.y > py && px < ((B.x - A.x) * (py - A.y)) / (B.y - A.y) + A.x) inside = !inside;
              const ex = B.x - A.x, ey = B.y - A.y, l = ex * ex + ey * ey;
              const t = l ? Math.max(0, Math.min(1, ((px - A.x) * ex + (py - A.y) * ey) / l)) : 0;
              d = Math.min(d, Math.hypot(px - A.x - t * ex, py - A.y - t * ey));
            }
          const dm = inside ? 0 : d * mPer;
          if (dm > R) continue;
          const c = got.get(f.cid) as number[] | undefined;
          const area = f.area * T * T;
          // タイルの端で切れた建物は、近いほうの距離と大きいほうの面積を使う
          if (c) { c[5] = Math.min(c[5], dm); c[6] = Math.max(c[6], area); }
          else got.set(f.cid, [f.cid, f.name, f.lv, f.h, f.tap, dm, area, f.lng, f.lat]);
        }
      }
    if (got.size) res.push([p.i, [...got.values()].sort((a, b) => (a[5] as number) - (b[5] as number)).map((c) => c.map((v, j) => (j === 5 || j === 6 ? +(v as number).toFixed(1) : j > 6 ? +(v as number).toFixed(6) : v)))]);
  }
}
writeFileSync(join(HN, `cand-${SH}.json`), JSON.stringify(res));
console.log({ 組: SH, 住所: res.length, 点なし: noGeo, 号まで出ない: ban });
await fh.close();
