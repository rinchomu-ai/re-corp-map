/**
 * 点群（LAS）から高さを計算するための、区画ごとの建物の形（平面直角座標 第1系・m）を書き出す（2026-12-30）
 *   npx tsx scripts/tiles/las-footprints.ts <japan-buildings.pmtiles> 01KE5742 01KE9824 … → ../re-corp-map-work/dsm/naga/fp-<区画>.json
 * 1棟 = [cid, 階数, 実測(PLATEAU。答え合わせ用), 経度, 緯度, 輪[[x東,y北],…]]
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
const J = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const OUT = "../re-corp-map-work/dsm/naga"; mkdirSync(OUT, { recursive: true });
// 緯度経度 → 平面直角座標 第1系（国土地理院の式。原点 33N 129.5E）
const F = 298.257222101, n = 1 / (2 * F - 1), R = Math.PI / 180;
const A = [1 + n ** 2 / 4 + n ** 4 / 64, (-3 / 2) * (n - n ** 3 / 8 - n ** 5 / 64), (15 / 16) * (n ** 2 - n ** 4 / 4), (-35 / 48) * (n ** 3 - (5 / 16) * n ** 5), (315 / 512) * n ** 4, (-693 / 1280) * n ** 5];
const al = [0, n / 2 - (2 / 3) * n ** 2 + (5 / 16) * n ** 3 + (41 / 180) * n ** 4, (13 / 48) * n ** 2 - (3 / 5) * n ** 3 + (557 / 1440) * n ** 4, (61 / 240) * n ** 3 - (103 / 140) * n ** 4, (49561 / 161280) * n ** 4];
const M = (0.9999 * 6378137) / (1 + n), S = (p: number) => M * (A[0] * p + A.slice(1).reduce((s, v, i) => s + v * Math.sin(2 * (i + 1) * p), 0));
export function plane(lng: number, lat: number): [number, number] {
  const p = lat * R, l = (lng - 129.5) * R, k = (2 * Math.sqrt(n)) / (1 + n), t = Math.sinh(Math.atanh(Math.sin(p)) - k * Math.atanh(k * Math.sin(p)));
  const x = Math.atan2(t, Math.cos(l)), e = Math.atanh(Math.sin(l) / Math.sqrt(1 + t * t)); let X = x, Y = e;
  for (let j = 1; j < 5; j++) { X += al[j] * Math.sin(2 * j * x) * Math.cosh(2 * j * e); Y += al[j] * Math.cos(2 * j * x) * Math.sinh(2 * j * e); }
  return [M * A[0] * Y, M * A[0] * X - S(33 * R)]; // 東・北
}
/** 区画の番号 → [西,南,東,北]（m）。縦750m・横1000m */
export function box(c: string): [number, number, number, number] {
  const d = [...c.slice(4)].map(Number); let N = 300000 - (c.charCodeAt(2) - 65) * 30000 - d[0] * 3000, E = -160000 + (c.charCodeAt(3) - 65) * 40000 + d[1] * 4000;
  N -= ((d[2] - 1) >> 1) * 1500 + ((d[3] - 1) >> 1) * 750; E += ((d[2] - 1) & 1) * 2000 + ((d[3] - 1) & 1) * 1000;
  return [E, N - 750, E + 1000, N];
}
const [file, ...codes] = process.argv.slice(2);
const meas = new Map<string, number>(), dir = "public/data/plateau/";
for (const f of readdirSync(dir)) if (/^c42.*\d\.json$/.test(f)) for (const [c, h] of Object.entries(J(dir + f).heights ?? {})) meas.set(c, h as number);
const fh = await open(file, "r");
const pm = new PMTiles({ getKey: () => file, getBytes: async (o: number, l: number) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } } as Source);
const Z = 2 ** 14;
for (const code of codes) {
  const [w, s, e, nn] = box(code), seen = new Set<string>(), out: unknown[] = [];
  // 区画の中心のおよその緯度経度から、まわりの升を読む
  const la0 = 33 + (s + nn) / 2 / 110900, lo0 = 129.5 + (w + e) / 2 / (111320 * Math.cos(la0 * R));
  const tx = Math.floor(((lo0 + 180) / 360) * Z), ty = Math.floor(((1 - Math.asinh(Math.tan(la0 * R)) / Math.PI) / 2) * Z);
  for (let X = tx - 1; X <= tx + 1; X++) for (let Y = ty - 1; Y <= ty + 1; Y++) {
    const r = await pm.getZxy(14, X, Y); if (!r) continue;
    const L = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building; if (!L) continue;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i), p = f.properties as Record<string, unknown>, cid = String(p.cid ?? f.id); if (seen.has(cid)) continue;
      const g = f.loadGeometry()[0]; if (g.some((q) => q.x < 0 || q.y < 0 || q.x > L.extent || q.y > L.extent)) continue; // 升の境で切れた形は使わない
      const ll = g.map((q) => [((X + q.x / L.extent) / Z) * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - (2 * (Y + q.y / L.extent)) / Z))) / R]);
      const ring = ll.map(([a, b]) => plane(a, b).map((v) => +v.toFixed(2)));
      if (ring.some(([a, b]) => a < w || a > e || b < s || b > nn)) continue;
      seen.add(cid);
      out.push([cid, typeof p.levels === "number" ? p.levels : null, meas.get(cid) ?? null, +(ll.reduce((a, q) => a + q[0], 0) / ll.length).toFixed(6), +(ll.reduce((a, q) => a + q[1], 0) / ll.length).toFixed(6), ring, typeof p.height === "number" ? 1 : 0]);
    }
  }
  writeFileSync(`${OUT}/fp-${code}.json`, JSON.stringify(out));
  console.log(code, "範囲", [w, s, e, nn].join(","), "建物", out.length, "実測あり", out.filter((x) => (x as unknown[])[2]).length);
}
await fh.close();
