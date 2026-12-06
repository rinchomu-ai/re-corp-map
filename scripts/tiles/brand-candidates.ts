/**
 * ブランドの候補を探す（2026-12-06 ユーザー指示「ブランドを増やせないか見てみて。マップへの追加判断はまだ」）
 *   npx tsx scripts/tiles/brand-candidates.ts [japan-buildings.pmtiles]
 * - 全国の建物タイルの建物名のうち、今の表（data/curated/brands.json）に当たらないものを、名前の頭の言葉（カタカナ・英字3文字以上）でまとめる
 * - 頭の言葉ごとに、会社の証拠を数える：会社情報の一覧（public/data/hints/index.json）と調査データ（data/focus/research.json）で、
 *   同じ頭の言葉の建物の開発会社・運営会社がどの会社にどれだけ偏っているか
 * - 地図には何も足さない。出力は ../re-corp-map-work/brands/brand-candidates.json（見て決めるための一覧）
 */
import { open } from "node:fs/promises";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { brandOf } from "../lib/brands";

const ROOT = join(import.meta.dirname, "..", "..");
const file = process.argv[2] ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const OUT_DIR = join(ROOT, "../re-corp-map-work/brands");

// 1. タイルの建物名（cid ごとに1回）
const fh = await open(file, "r");
const source: Source = { getKey: () => file, getBytes: async (o, l) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } };
const pm = new PMTiles(source);
const h = await pm.getHeader();
const Z = h.maxZoom, n = 2 ** Z;
const lon2x = (lon: number) => Math.floor(((lon + 180) / 360) * n);
const lat2y = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
const names = new Map<string, { lng: number; lat: number }[]>();
const seen = new Set<string>();
for (let x = lon2x(h.minLon); x <= lon2x(h.maxLon); x++)
  for (let y = lat2y(h.maxLat); y <= lat2y(h.minLat); y++) {
    const t = await pm.getZxy(Z, x, y);
    if (!t?.data) continue;
    let buf = Buffer.from(t.data);
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
    const L = new VectorTile(new Pbf(buf)).layers.building;
    if (!L) continue;
    const lng = ((x + 0.5) / n) * 360 - 180;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))) * 180) / Math.PI;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      const name = String(f.properties.name ?? "").trim();
      const cid = String(f.properties.cid ?? "");
      if (!name || !cid || seen.has(cid)) continue;
      seen.add(cid);
      (names.get(name) ?? names.set(name, []).get(name)!).push({ lng, lat });
    }
  }

// 2. 頭の言葉でまとめる（今の表に当たる建物は除く）
const strip = (s: string) => s.normalize("NFKC").trim().replace(/^(?:ザ[・･ ]?|THE ?)/i, "");
export const headOf = (s: string) => strip(s).match(/^([ァ-ヶー・]{3,14}|[A-Za-z][A-Za-z'&]{2,14})/)?.[1].replace(/・$/, "").toUpperCase() ?? null;
type H = { names: Set<string>; bldgs: number; cells: Set<string>; ex: string[]; dev: Map<string, number>; other: Map<string, number> };
const by = new Map<string, H>();
let matched = 0;
for (const [name, locs] of names) {
  if (brandOf(name, locs[0].lng, locs[0].lat)) {
    matched += locs.length;
    continue;
  }
  const hd = headOf(name);
  if (!hd) continue;
  const x = by.get(hd) ?? by.set(hd, { names: new Set(), bldgs: 0, cells: new Set(), ex: [], dev: new Map(), other: new Map() }).get(hd)!;
  x.names.add(name);
  x.bldgs += locs.length;
  for (const l of locs) x.cells.add(`${Math.floor(l.lng)},${Math.floor(l.lat)}`);
  if (x.ex.length < 6) x.ex.push(name);
}

// 3. 会社の証拠
const hints = JSON.parse(readFileSync(join(ROOT, "public/data/hints/index.json"), "utf8"));
const coName = (c: unknown) => (typeof c === "string" ? c : Array.isArray(c) ? String(c[0]) : String((c as { name?: string })?.name ?? ""));
for (const b of Object.values(hints.buildings) as [string, string, number, number, number[][]][]) {
  const x = by.get(headOf(b[0] ?? "") ?? "");
  if (!x) continue;
  for (const it of b[4] ?? []) {
    const role = hints.roles[it[0]];
    const c = coName(hints.companies[it[1]]);
    if (!c || /^Q\d+$/.test(c)) continue;
    const m = role === "developer" ? x.dev : x.other;
    m.set(c, (m.get(c) ?? 0) + 1);
  }
}
const research = JSON.parse(readFileSync(join(ROOT, "data/focus/research.json"), "utf8")).buildings as Record<string, { name: string | null; relations: { role: string; company: string }[] }>;
for (const b of Object.values(research)) {
  const x = b.name ? by.get(headOf(b.name) ?? "") : undefined;
  if (!x) continue;
  for (const r of b.relations) if (r.role === "developer") x.dev.set(r.company, (x.dev.get(r.company) ?? 0) + 1);
}
const top = (m: Map<string, number>) => {
  const t = [...m].sort((a, b) => b[1] - a[1]);
  const s = t.reduce((a, b) => a + b[1], 0);
  return t[0] ? { company: t[0][0], n: t[0][1], of: s, share: +(t[0][1] / s).toFixed(2) } : null;
};
const rows = [...by]
  .filter(([, x]) => x.names.size >= 5)
  .map(([head, x]) => ({ head, names: x.names.size, buildings: x.bldgs, areas: x.cells.size, developer: top(x.dev), other: top(x.other), examples: x.ex }))
  .sort((a, b) => b.names - a.names);
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, "brand-candidates.json"), JSON.stringify({ generated_at: new Date().toISOString(), matched_by_table: matched, rows }, null, 1) + "\n");
console.log({ 名前のある建物: seen.size, 今の表で当たる建物: matched, 候補の頭の言葉: rows.length });
