/**
 * 敷地（学校・大学・病院・公営住宅・役所など）の中の、地図になく国の3Dデータ（PLATEAU）だけにある棟を集める（2027-01-01・通信なし）
 *   npx tsx scripts/focus/site-extra.ts <japan-sites.pmtiles> <出力.json> [最小の㎡=300] --part=0/4
 * 出力の形は site-unnamed.ts と同じ（["plateau/…", "", 0, lng, lat, 敷地, ㎡, 高さ]）。利用者の指摘「ここだけ情報ないけどこれも大学の一部だと思う」
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
const [sf, out, min = "300"] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const [pi, pn] = (process.argv.find((a) => a.startsWith("--part="))?.slice(7) ?? "0/1").split("/").map(Number);
/** --factory：工場・会社・店の敷地だけを集める（2027-01-03） */
const FACTORY = process.argv.includes("--factory");
const H = JSON.parse(readFileSync("public/data/hints/index.json", "utf8")).buildings as Record<string, unknown>;
const mk = async (file: string) => { const fh = await open(file, "r"); return new PMTiles({ getKey: () => file, getBytes: async (o, l) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } }); };
const S = await mk(sf);
type Pt = { x: number; y: number };
const inside = (x: number, y: number, rings: Pt[][]) => { let c = false; for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i].y > y !== r[j].y > y && x < ((r[j].x - r[i].x) * (y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) c = !c; return c; };
type Site = { k: string; p: Record<string, unknown>; g: Pt[][] };
const n = 2 ** 14, tiles = new Map<string, Promise<{ s: Site[]; e: number }>>();
const sites = (x: number, y: number) => { const key = x + "/" + y; let v = tiles.get(key); if (!v) tiles.set(key, (v = (async () => {
  const s: Site[] = [], a = await S.getZxy(14, x, y); if (!a) return { s, e: 4096 };
  const L = new VectorTile(new Pbf(new Uint8Array(a.data))).layers.site; if (!L) return { s, e: 4096 };
  for (let i = 0; i < L.length; i++) { const f = L.feature(i), p = f.properties; if (!p.name) continue; const k = FACTORY ? (/^(?:industrial|commercial|retail)$/.test(String(p.landuse)) || p.man_made === "works" || p.office || p.shop || p.tourism === "hotel" ? "工場" : null) : /hospital/.test(String(p.amenity)) ? "病院" : /school|kindergarten|college/.test(String(p.amenity)) ? "学校" : p.amenity === "university" ? "大学" : p.landuse === "residential" && /営|^UR|公社|都市機構/.test(String(p.name) + String(p.operator ?? "")) ? "団地" : /^(?:townhall|fire_station|police|courthouse|prison|social_facility|research_institute|driving_school|clinic)$/.test(String(p.amenity)) || p.man_made || /^(?:stadium|sports_centre|water_park|golf_course|resort)$/.test(String(p.leisure)) || p.tourism ? "施設" : null; if (k) s.push({ k, p, g: f.loadGeometry() as Pt[][] }); }
  const o = ["病院", "学校", "大学", "団地", "施設"]; s.sort((q, r) => o.indexOf(q.k) - o.indexOf(r.k)); return { s, e: L.extent }; })())); return v; };
const res: unknown[] = [], cnt: Record<string, number> = {}; let all = 0;
const files = readdirSync("public/data/plateau").filter((f) => f.endsWith("-extra.geojson")).filter((_, i) => i % pn === pi);
for (const f of files) {
  const j = JSON.parse(readFileSync("public/data/plateau/" + f, "utf8")) as { features: { properties: { id: string; h: number }; geometry: { type: string; coordinates: number[][][] | number[][][][] } }[] };
  for (const b of j.features) { const h = Number(b.properties.h); if (!(h > 0 && h < 700)) continue; all++;
    const r = (b.geometry.type === "Polygon" ? b.geometry.coordinates[0] : b.geometry.coordinates[0][0]) as number[][]; if (!r?.length) continue;
    const kx = 111320 * Math.cos((r[0][1] * Math.PI) / 180), ky = 110950; let ar = 0, cx = 0, cy = 0;
    for (let i = 0; i < r.length - 1; i++) { const x1 = (r[i][0] - r[0][0]) * kx, y1 = (r[i][1] - r[0][1]) * ky, x2 = (r[i + 1][0] - r[0][0]) * kx, y2 = (r[i + 1][1] - r[0][1]) * ky, c = x1 * y2 - x2 * y1; ar += c; cx += (x1 + x2) * c; cy += (y1 + y2) * c; }
    const m2 = Math.abs(ar) / 2; if (m2 < +min) continue; const lng = r[0][0] + cx / (3 * ar) / kx, lat = r[0][1] + cy / (3 * ar) / ky, cid = "plateau/" + b.properties.id; if (H[cid]) continue;
    const X = ((lng + 180) / 360) * n, t = (lat * Math.PI) / 180, Y = ((1 - Math.asinh(Math.tan(t)) / Math.PI) / 2) * n, tx = Math.floor(X), ty = Math.floor(Y);
    const { s, e } = await sites(tx, ty); const q = s.find((z) => inside((X - tx) * e, (Y - ty) * e, z.g)); if (!q) continue;
    cnt[q.k] = (cnt[q.k] ?? 0) + 1; res.push([cid, "", 0, +lng.toFixed(6), +lat.toFixed(6), q.p, Math.round(m2), h]); }
}
writeFileSync(out, JSON.stringify(res)); console.log("3Dだけの棟", all, "敷地の中", res.length, cnt); process.exit(0);
