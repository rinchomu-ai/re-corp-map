/**
 * 大学・病院の敷地（OSM の形）の中にある棟を、1つの施設にまとめる表を作る（2027-01-03 ユーザー指示「大学はワンクリックで施設全体」「別の施設は別でいい」）
 *   npx tsx scripts/campus-groups.ts --part=0/3（3本同時）→ ../re-corp-map-work/campus-<n>.json → npx tsx scripts/facility-groups.ts が読む
 * いちばん内側の敷地に入れる（大学の中の附属病院・附属学校は、それぞれ別の施設になる）
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
// @ts-expect-error 型のない .mjs
import { uniName } from "./focus/campus-rules.mjs";
import { open } from "node:fs/promises";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
type Pt = { x: number; y: number };
const W = "../re-corp-map-work/out/", [pi, pn] = (process.argv.find((a) => a.startsWith("--part="))?.slice(7) ?? "0/1").split("/").map(Number);
const mk = async (file: string) => { const fh = await open(file, "r"); return new PMTiles({ getKey: () => file, getBytes: async (o, l) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) as ArrayBuffer }; } }); };
const S = await mk(W + "japan-sites.pmtiles"), B = await mk(W + "japan-buildings.pmtiles"), h = await S.getHeader(), n = 2 ** 14;
const tx = (l: number) => Math.floor(((l + 180) / 360) * n), ty = (l: number) => Math.floor(((1 - Math.asinh(Math.tan((l * Math.PI) / 180)) / Math.PI) / 2) * n);
const inside = (x: number, y: number, rs: Pt[][]) => { let c = false; for (const r of rs) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i].y > y !== r[j].y > y && x < ((r[j].x - r[i].x) * (y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) c = !c; return c; };
const area = (rs: Pt[][]) => { let a = 0; for (const r of rs) for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j].x * r[i].y - r[i].x * r[j].y; return Math.abs(a / 2); };
const out: Record<string, { name: string; k: string; op: string; b: [string, string, string, number, number, number][] }> = {}, seen = new Set<string>();
for (let x = tx(h.minLon); x <= tx(h.maxLon); x++) if (x % pn === pi) for (let y = ty(h.maxLat); y <= ty(h.minLat); y++) {
  const a = await S.getZxy(14, x, y); if (!a) continue; const L = new VectorTile(new Pbf(new Uint8Array(a.data))).layers.site; if (!L) continue;
  const s: { k: string; p: Record<string, unknown>; g: Pt[][]; a: number }[] = [];
  for (let i = 0; i < L.length; i++) { const f = L.feature(i), m = String(f.properties.amenity ?? ""), nm = String(f.properties.name ?? ""); const k = /^(?:university|college)$/.test(m) || uniName(nm, m) ? "大学" : m === "hospital" ? "病院" : /^(?:school|kindergarten)$/.test(m) ? "学校" : ""; if (!k || !nm) continue; const g = f.loadGeometry(); s.push({ k, p: f.properties, g, a: area(g) }); }
  if (!s.some((q) => q.k !== "学校")) continue; s.sort((p, q) => p.a - q.a);
  const b = await B.getZxy(14, x, y), M = b && new VectorTile(new Pbf(new Uint8Array(b.data))).layers.building; if (!M) continue;
  const lat0 = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))) * 180) / Math.PI, px = (40075016.7 * Math.cos((lat0 * Math.PI) / 180)) / n / M.extent;
  for (let i = 0; i < M.length; i++) { const f = M.feature(i), q = f.properties, c = String(q.cid); if (seen.has(c)) continue; const r = f.loadGeometry(); if (!r[0]?.length) continue; let cx = 0, cy = 0, w = 0; for (const p of r[0]) { cx += p.x; cy += p.y; w++; } cx /= w; cy /= w; if (cx < 0 || cy < 0 || cx >= M.extent || cy >= M.extent) continue;
    const t = s.find((z) => inside(cx, cy, z.g)); if (!t || t.k === "学校") continue; seen.add(c); const X = (x + cx / M.extent) / n, Y = (y + cy / M.extent) / n;
    (out[String(t.p.sid)] ??= { name: String(t.p.name), k: t.k, op: String(t.p.operator ?? ""), b: [] }).b.push([c, String(q.name ?? ""), String(q.building ?? ""), Math.round(area(r) * px * px), +(X * 360 - 180).toFixed(6), +((Math.atan(Math.sinh(Math.PI * (1 - 2 * Y))) * 180) / Math.PI).toFixed(6)]); }
}
// 国の3Dデータにしか棟がない敷地（scripts/focus/site-extra.ts → opendata/sitex.json）は campus-3.json へ
const SX = "../re-corp-map-work/opendata/sitex.json";
if (pi === 0 && existsSync(SX)) {
  const e: typeof out = {};
  for (const [c, , , lng, lat, p, a] of JSON.parse(readFileSync(SX, "utf8"))) {
    const m = String(p.amenity ?? ""), nm = String(p.name ?? ""), k = /^(?:university|college)$/.test(m) || uniName(nm, m) ? "大学" : m === "hospital" ? "病院" : "";
    if (k && nm) (e[p.sid] ??= { name: nm, k, op: String(p.operator ?? ""), b: [] }).b.push([c, "", "", a, lng, lat]);
  }
  writeFileSync("../re-corp-map-work/campus-3.json", JSON.stringify(e));
}
writeFileSync(`../re-corp-map-work/campus-${pi}.json`, JSON.stringify(out)); const v = Object.values(out); console.log(pi, "敷地", v.length, "棟", v.reduce((p, q) => p + q.b.length, 0)); process.exit(0);
