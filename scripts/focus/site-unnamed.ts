/**
 * 敷地（学校・大学・病院・公営住宅）の中の「名前のない大きな棟」を集める（2027-01-01・通信なし）
 *   npx tsx scripts/focus/site-unnamed.ts <japan-sites.pmtiles> <japan-buildings.pmtiles> <出力.json> [最小の㎡=500]
 * 出力の形は site-find.ts と同じ（[cid, "", 0, lng, lat, 敷地, ㎡]）
 */
import { readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
const [sf, bf, out, min = "500"] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
// --facility：役所・消防・警察・浄水場・体育施設など（施設）と、工場・店・事務所の敷地（会社）
// --residential：名前のある住宅の敷地すべて（同じ敷地の分かっている棟から引きつぐ用）
// --brand：分譲マンションなどの敷地（名前がブランドの決まりに合うもの）だけを対象にする
const BR = process.argv.includes("--brand") ? ((j) => (j.brands ?? j) as { pattern: string; flags?: string; category: string; role: string }[])(JSON.parse(readFileSync("data/curated/brands.json", "utf8"))).filter((b) => /マンション/.test(b.category) && b.role === "developer").map((b) => new RegExp(b.pattern, b.flags ?? "i")) : null;
const H = JSON.parse(readFileSync("public/data/hints/index.json", "utf8")).buildings as Record<string, unknown>;
const mk = async (file: string) => { const fh = await open(file, "r"); return new PMTiles({ getKey: () => file, getBytes: async (o, l) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } }); };
const S = await mk(sf), B = await mk(bf);
type Pt = { x: number; y: number };
const inside = (x: number, y: number, rings: Pt[][]) => { let c = false; for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i].y > y !== r[j].y > y && x < ((r[j].x - r[i].x) * (y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) c = !c; return c; };
const h = await S.getHeader(), n = 2 ** 14, tx = (lng: number) => Math.floor(((lng + 180) / 360) * n), ty = (lat: number) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n); };
const res: unknown[] = [], seen = new Set<string>(), cnt: Record<string, Record<number, number>> = {};
// --part=0/4：経度の列を n 本に分けて同時に動かす用
const [pi, pn] = (process.argv.find((a) => a.startsWith("--part="))?.slice(7) ?? "0/1").split("/").map(Number);
for (let x = tx(h.minLon); x <= tx(h.maxLon); x++) if (x % pn === pi) for (let y = ty(h.maxLat); y <= ty(h.minLat); y++) {
  const a = await S.getZxy(14, x, y); if (!a) continue;
  const L = new VectorTile(new Pbf(new Uint8Array(a.data))).layers.site; if (!L) continue;
  const s: { k: string; p: Record<string, unknown>; g: Pt[][] }[] = [];
  for (let i = 0; i < L.length; i++) { const f = L.feature(i), p = f.properties; if (!p.name) continue; const k = process.argv.includes("--facility") ? (/^(?:townhall|fire_station|police|courthouse|prison|social_facility|research_institute|driving_school|clinic)$/.test(String(p.amenity)) || p.man_made || /^(?:stadium|sports_centre|water_park|golf_course|resort)$/.test(String(p.leisure)) || p.tourism ? "施設" : /^(?:industrial|commercial|retail)$/.test(String(p.landuse)) || p.office || p.shop || p.power ? "会社" : null) : process.argv.includes("--residential") ? (p.landuse === "residential" ? "団地" : null) : BR ? (p.landuse === "residential" && BR.some((r) => r.test(String(p.name).normalize("NFKC").trim())) ? "団地" : null) : /hospital/.test(String(p.amenity)) ? "病院" : /school|kindergarten|college/.test(String(p.amenity)) ? "学校" : p.amenity === "university" ? "大学" : p.landuse === "residential" && /営|^UR|公社|都市機構/.test(String(p.name) + String(p.operator ?? "")) ? "団地" : null; if (k) s.push({ k, p, g: f.loadGeometry() }); }
  if (!s.length) continue; s.sort((q, r) => ["病院", "学校", "大学", "団地"].indexOf(q.k) - ["病院", "学校", "大学", "団地"].indexOf(r.k));
  const b = await B.getZxy(14, x, y); if (!b) continue; const M = new VectorTile(new Pbf(new Uint8Array(b.data))).layers.building; if (!M) continue;
  const lat0 = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))) * 180) / Math.PI, px = (40075016.7 * Math.cos((lat0 * Math.PI) / 180)) / n / M.extent;
  for (let i = 0; i < M.length; i++) { const f = M.feature(i), q = f.properties, c = String(q.cid); if (q.name || H[c] || seen.has(c) || /^(?:roof|carport|garage|shed|greenhouse)$/.test(String(q.building))) continue; const r = f.loadGeometry()[0]; if (!r?.length) continue; let ar = 0, cx = 0, cy = 0; for (let j = 0; j < r.length - 1; j++) ar += r[j].x * r[j + 1].y - r[j + 1].x * r[j].y; const m2 = (Math.abs(ar) / 2) * px * px; if (m2 < +min) continue; for (const p of r) { cx += p.x; cy += p.y; } cx /= r.length; cy /= r.length; if (cx < 0 || cy < 0 || cx >= M.extent || cy >= M.extent) continue;
    const t = s.find((z) => inside(cx, cy, z.g)); if (!t) continue; seen.add(c); const e = (cnt[t.k] ??= {}); for (const w of [500, 1000, 2000]) if (m2 >= w) e[w] = (e[w] ?? 0) + 1;
    const X = (x + cx / M.extent) / n, Y = (y + cy / M.extent) / n; res.push([c, "", 0, +(X * 360 - 180).toFixed(6), +((Math.atan(Math.sinh(Math.PI * (1 - 2 * Y))) * 180) / Math.PI).toFixed(6), t.p, Math.round(m2)]); }
}
writeFileSync(out, JSON.stringify(res)); console.log("棟", res.length, cnt); process.exit(0);
