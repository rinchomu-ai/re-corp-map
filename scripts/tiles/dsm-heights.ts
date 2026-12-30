/**
 * PLATEAU にない市の建物の高さを、県の航空レーザー測量（DSM 建物込みの高さ − DEM 地面の高さ）から計算する（2026-12-30）
 *   npx tsx scripts/tiles/dsm-heights.ts <japan-buildings.pmtiles> --check[=200]  … PLATEAU の実測がある建物で答え合わせだけ
 *   npx tsx scripts/tiles/dsm-heights.ts <japan-buildings.pmtiles> --write        … ../re-corp-map-work/dsm/hyogo-raw.json へ
 * 出典: 兵庫県 全域数値地形図_ポータル（2010〜2018年度）を産総研がタイルにしたもの（https://tiles.gsj.jp/tiles/elev/tiles.html）
 * タイルは ../re-corp-map-work/dsm/ に保存し、2回目以降は取り直さない。間隔をあけて取る
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
const ROOT = join(import.meta.dirname, "../.."), WORK = join(ROOT, "../re-corp-map-work/dsm/hyogo");
mkdirSync(WORK, { recursive: true });
const J = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const BOX = [134.24, 34.14, 135.48, 35.68], Z = 17, arg = (k: string) => process.argv.find((a) => a === `--${k}` || a.startsWith(`--${k}=`))?.split("=")[1];
const CHECK = process.argv.some((a) => a.startsWith("--check")), N = Number(arg("check") ?? 200), LIMIT = Number(arg("limit") ?? 1e9);
// 8bit の PNG（RGB・RGBA・パレット）だけ読む
function png(b: Buffer): { px: Uint8Array; w: number } {
  let o = 8, w = 0, ct = 0, pal: Buffer | null = null, tr: Buffer | null = null, il = 0, bd = 8; const id: Buffer[] = [];
  while (o < b.length) { const n = b.readUInt32BE(o), t = b.toString("latin1", o + 4, o + 8), d = b.subarray(o + 8, o + 8 + n); if (t === "IHDR") (w = d.readUInt32BE(0)), (bd = d[8]), (ct = d[9]), (il = d[12]); else if (t === "PLTE") pal = d; else if (t === "tRNS") tr = d; else if (t === "IDAT") id.push(d); o += 12 + n; }
  if (il || bd !== 8) throw new Error(`読めない PNG bit=${bd} interlace=${il}`);
  const c = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct]!, r = inflateSync(Buffer.concat(id)), st = w * c, cur = new Uint8Array(st * w), px = new Uint8Array(w * w * 4);
  for (let y = 0; y < w; y++) { const f = r[y * (st + 1)]; for (let x = 0; x < st; x++) { const v = r[y * (st + 1) + 1 + x], A = x >= c ? cur[y * st + x - c] : 0, B = y ? cur[(y - 1) * st + x] : 0, C = x >= c && y ? cur[(y - 1) * st + x - c] : 0; let p = 0; if (f === 1) p = A; else if (f === 2) p = B; else if (f === 3) p = (A + B) >> 1; else if (f === 4) { const q = A + B - C, a = Math.abs(q - A), e = Math.abs(q - B), g = Math.abs(q - C); p = a <= e && a <= g ? A : e <= g ? B : C; } cur[y * st + x] = v + p; } }
  for (let i = 0; i < w * w; i++) { const s = i * c; if (ct === 3) { const k = cur[s]; px.set([pal![k * 3], pal![k * 3 + 1], pal![k * 3 + 2], tr && k < tr.length ? tr[k] : 255], i * 4); } else px.set([cur[s], cur[s + 1], cur[s + 2], c === 4 ? cur[s + 3] : 255], i * 4); }
  return { px, w };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let got = 0, none = 0;
async function elev(src: string, x: number, y: number): Promise<Float32Array | null> {
  const f = join(WORK, `${src}_${x}_${y}.png`);
  if (!existsSync(f)) {
    for (let t = 0; ; t++) {
      const r = await fetch(`https://tiles.gsj.jp/tiles/elev/${src}/${Z}/${y}/${x}.png`, { headers: { "user-agent": "building-map-research/1.0" }, signal: AbortSignal.timeout(20000) }).catch(() => null);
      if (r?.ok) { writeFileSync(f, Buffer.from(await r.arrayBuffer())); got++; break; }
      if (r?.status === 404) { writeFileSync(f, ""); none++; break; }
      if (t >= 4) throw new Error(`取れない ${src} ${x} ${y} ${r?.status}`);
      await wait(3000 * (t + 1));
    }
    await wait(60);
  }
  const b = readFileSync(f);
  if (!b.length) return null;
  const { px, w } = png(b), e = new Float32Array(w * w);
  for (let i = 0; i < w * w; i++) { const r = px[i * 4]; e[i] = px[i * 4 + 3] === 0 ? NaN : ((r < 128 ? r : r - 256) * 65536 + px[i * 4 + 1] * 256 + px[i * 4 + 2]) * 0.01; }
  return e;
}
// 建物
const measured = new Map<string, number>();
for (const f of readdirSync(join(ROOT, "public/data/plateau"))) if (/^c28\d+.*\d\.json$/.test(f)) for (const [c, h] of Object.entries(J(join(ROOT, "public/data/plateau", f)).heights ?? {})) measured.set(c, h as number);
const LH = (CHECK ? {} : J(process.env.LIST_HEIGHTS ?? join(ROOT, "../rcm-deploy/dist/data/list-heights.json"))) as Record<string, number>;
const inBox = (lo: number, la: number) => lo > BOX[0] && lo < BOX[2] && la > BOX[1] && la < BOX[3];
const want: [string, number, number][] = [];
for (const [c, v] of Object.entries(J(join(ROOT, "public/data/hints/index.json")).buildings as Record<string, [string, string, number, number]>)) {
  if (v[2] == null || !inBox(v[2], v[3])) continue;
  if (CHECK ? measured.has(c) : LH[c] == null && !measured.has(c)) want.push([c, v[2], v[3]]);
}
const NN = 2 ** Z, tx = (lo: number) => ((lo + 180) / 360) * NN, ty = (la: number) => ((1 - Math.asinh(Math.tan((la * Math.PI) / 180)) / Math.PI) / 2) * NN;
let tiles = [...new Set(want.map(([, lo, la]) => `${Math.floor(tx(lo))},${Math.floor(ty(la))}`))];
if (CHECK) tiles = tiles.filter((_, i) => i % Math.max(1, Math.floor(tiles.length / N)) === 0).slice(0, N);
tiles = tiles.slice(0, LIMIT);
console.log("実測あり", measured.size, "対象の建物", want.length, "タイル", tiles.length);
const file = process.argv[2], fh = await open(file, "r");
const pm = new PMTiles({ getKey: () => file, getBytes: async (o: number, l: number) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } } as Source);
const need = new Set(tiles), done = new Map<string, { h: number[]; lv: number | null; area: number; at: [number, number] }>();
const by14 = new Map<string, Set<string>>();
for (const t of tiles) { const [x, y] = t.split(",").map(Number), k = `${x >> 3},${y >> 3}`; (by14.get(k) ?? by14.set(k, new Set()).get(k)!).add(t); }
const q = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
let ti = 0;
for (const [k, ts] of by14) {
  const [X, Y] = k.split(",").map(Number), r = await pm.getZxy(14, X, Y);
  if (!r) continue;
  const L = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;
  if (!L) continue;
  const S = (8 * 256) / L.extent, dsm = new Map<string, Float32Array | null>(), dem = new Map<string, Float32Array | null>();
  const list = [...ts];
  for (let i = 0; i < list.length; i += 2) await Promise.all(list.slice(i, i + 2).flatMap((t) => { const [x, y] = t.split(",").map(Number); return [elev("hyogodsm", x, y).then((e) => dsm.set(t, e)), elev("hyogodem", x, y).then((e) => dem.set(t, e))]; }));
  if (++ti % 100 === 0) console.log(" 升", ti, "/", by14.size, "取得", got);
  for (let i = 0; i < L.length; i++) {
    const f = L.feature(i), rg = f.loadGeometry().map((g) => g.map((p) => ({ x: p.x * S, y: p.y * S })));
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const p of rg[0]) (a = Math.min(a, p.x)), (b = Math.min(b, p.y)), (c = Math.max(c, p.x)), (d = Math.max(d, p.y));
    if (a < 0 || b < 0 || c >= 2048 || d >= 2048 || (c - a) * (d - b) > 250000) continue;
    const s: number[] = [], g: number[] = []; let miss = false, n0 = 0;
    for (let y = Math.floor(b); y <= d && !miss; y++) for (let x = Math.floor(a); x <= c; x++) {
      let ins = false; const cx = x + 0.5, cy = y + 0.5;
      for (const ring of rg) for (let m = 0, n = ring.length - 1; m < ring.length; n = m++) { const A = ring[m], B = ring[n]; if (A.y > cy !== B.y > cy && cx < ((B.x - A.x) * (cy - A.y)) / (B.y - A.y) + A.x) ins = !ins; }
      if (!ins) continue;
      const t = `${X * 8 + (x >> 8)},${Y * 8 + (y >> 8)}`;
      if (!need.has(t)) { miss = true; break; }
      const u = (y & 255) * 256 + (x & 255), v = dsm.get(t)?.[u], w = dem.get(t)?.[u];
      n0++;
      // 県の外・測量なしの画素は大きな値で埋まっている（84,119m になった）。日本の標高としてありえる値だけ使う
      if (v != null && v > -50 && v < 2000) s.push(v);
      if (w != null && w > -50 && w < 2000) g.push(w);
    }
    if (miss || s.length < 12 || g.length < 6 || s.length < n0 * 0.8) continue;
    if (!CHECK && typeof f.properties.height === "number") continue; // 地図に高さが書いてある建物はそちらを使う
    s.sort((m, n) => m - n); g.sort((m, n) => m - n);
    const base = q(g, 0.5), p = f.properties as Record<string, unknown>;
    done.set(String(p.cid ?? f.id), { h: [q(s, 0.5) - base, q(s, 0.75) - base, q(s, 0.9) - base, s[s.length - 1] - base], lv: typeof p.levels === "number" ? p.levels : null, area: s.length, at: [+(((X * 8 + (a + c) / 512) / NN) * 360 - 180).toFixed(6), +((Math.atan(Math.sinh(Math.PI * (1 - (2 * (Y * 8 + (b + d) / 512)) / NN))) * 180) / Math.PI).toFixed(6)] });
  }
}
console.log("計算できた建物", done.size, "取得", got, "タイルなし", none);
if (CHECK) {
  const T = [...done].filter(([c]) => measured.has(c)).map(([c, v]) => ({ m: measured.get(c)!, c, ...v }));
  for (const [lo, hi] of [[0, 1e3], [0, 10], [10, 20], [20, 40], [40, 1e3]]) {
    const l = T.filter((x) => x.m >= lo && x.m < hi);
    console.log(`実測${lo}〜${hi}m ${l.length}棟`, ["中央", "75%", "90%", "最大"].map((n, i) => { const e = l.map((x) => Math.abs(x.h[i] - x.m)).sort((a, b) => a - b); return `${n}:ずれの中央${q(e, 0.5)?.toFixed(1)}m 3m以内${Math.round((100 * e.filter((v) => v <= 3).length) / e.length)}% 5m以内${Math.round((100 * e.filter((v) => v <= 5).length) / e.length)}%`; }).join(" | "));
  }
  console.log(T.filter((x) => Math.abs(x.h[2] - x.m) > 8).slice(0, 12).map((x) => `${x.c} 実測${x.m} 計算${x.h.map((v) => v.toFixed(1)).join("/")} 階${x.lv}`).join("\n"));
} else if (process.argv.includes("--write")) {
  writeFileSync(join(WORK, "../hyogo-raw.json"), JSON.stringify(Object.fromEntries([...done].map(([c, v]) => [c, [...v.h.map((x) => +x.toFixed(1)), v.lv, v.area, ...v.at]]))) + "\n");
}
await fh.close();
