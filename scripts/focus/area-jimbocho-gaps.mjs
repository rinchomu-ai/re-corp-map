/**
 * 神保町駅周辺（中心 139.7577,35.6959 半径0.8km）の建物で、関係が空か少ないものを大きい順に並べる
 *   node scripts/focus/area-jimbocho-gaps.mjs
 * 入力: ../re-corp-map-work/out/japan-buildings.pmtiles（建物・階数）、public/data/hints/index.json（既存の関係）、
 *       data/focus/research.json と data/focus/pending/*.json（調査済み・合流待ち）
 * 出力: data/focus/area-jimbocho-gaps.json（pending には置かない。合流対象と混ざらないように）
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const ROOT = join(import.meta.dirname, "..", "..");
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const [cx, cy, R] = [139.7577, 35.6959, 0.8];
const ROLES = ["developer", "owner", "operator", "property_manager", "general_contractor", "designer"];

const idx = JSON.parse(readFileSync(join(ROOT, "public/data/hints/index.json"), "utf8"));
const roleName = (i) => idx.roles[i][0];
const compName = (i) => idx.companies[i][1];
const known = {}; // cid -> {role: Set(company)}
const add = (cid, role, company) => ((known[cid] ??= {})[role] ??= new Set()).add(company);
for (const [cid, b] of Object.entries(idx.buildings)) for (const it of b[4] ?? []) add(cid, roleName(it[1]), compName(it[0]));
const rs = JSON.parse(readFileSync(join(ROOT, "data/focus/research.json"), "utf8")).buildings;
for (const [cid, b] of Object.entries(rs)) for (const r of b.relations ?? []) add(cid, r.role, r.company);
const pd = join(ROOT, "data/focus/pending");
for (const f of readdirSync(pd).filter((f) => f.endsWith(".json") && !f.startsWith("area-jimbocho"))) {
  try {
    const j = JSON.parse(readFileSync(join(pd, f), "utf8"));
    for (const [cid, b] of Object.entries(j)) for (const r of b?.relations ?? []) if (r?.role) add(cid, r.role, r.company);
  } catch {}
}

const fh = await open(TILES, "r");
const pm = new PMTiles({
  getKey: () => TILES,
  getBytes: async (o, l) => {
    const b = Buffer.alloc(l);
    await fh.read(b, 0, l, o);
    return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) };
  },
});
const n = 2 ** 14;
const lon2x = (x) => Math.floor(((x + 180) / 360) * n);
const lat2y = (y) => Math.floor(((1 - Math.asinh(Math.tan((y * Math.PI) / 180)) / Math.PI) / 2) * n);
const dLng = R / (111 * Math.cos((cy * Math.PI) / 180)), dLat = R / 111;
const rows = [], seen = new Set();
for (let x = lon2x(cx - dLng); x <= lon2x(cx + dLng); x++)
  for (let y = lat2y(cy + dLat); y <= lat2y(cy - dLat); y++) {
    const r = await pm.getZxy(14, x, y);
    if (!r) continue;
    const L = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;
    if (!L) continue;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i), p = f.properties, cid = String(p.cid);
      if (seen.has(cid)) continue;
      const ring = f.loadGeometry()[0];
      // 面積（m²、このタイル内の部分）と重心。住所照合で「番地の中でいちばん大きい建物」を選ぶため
      let A = 0, gx = 0, gy = 0;
      for (let k = 0, m = ring.length - 1; k < ring.length; m = k++) { const c = ring[m].x * ring[k].y - ring[k].x * ring[m].y; A += c; gx += (ring[m].x + ring[k].x) * c; gy += (ring[m].y + ring[k].y) * c; }
      const g = A ? { x: gx / (3 * A), y: gy / (3 * A) } : ring[0];
      const mPerUnit = (40075016 * Math.cos((cy * Math.PI) / 180)) / n / L.extent;
      const area = Math.round(Math.abs(A / 2) * mPerUnit * mPerUnit);
      const lng = ((x + g.x / L.extent) / n) * 360 - 180;
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + g.y / L.extent)) / n))) * 180) / Math.PI;
      if (Math.hypot((lng - cx) * Math.cos((cy * Math.PI) / 180), lat - cy) * 111 > R) continue;
      seen.add(cid);
      const levels = p.levels ?? null, height = p.height ?? null;
      const name = p.name ?? idx.buildings[cid]?.[0] ?? null;
      if (!name && (levels ?? 0) < 8 && !process.env.JB_ALL) continue; // JB_ALL=1 で名前なし・低層も含める（住所照合用）
      if (["school", "shrine", "temple", "church"].includes(p.building)) continue;
      const k = known[cid] ?? {};
      const have = ROLES.filter((x) => k[x]?.size);
      rows.push({ cid, name, levels, height, building: p.building ?? null, area, lng: +lng.toFixed(5), lat: +lat.toFixed(5), have, roles: Object.fromEntries(Object.entries(k).map(([a, s]) => [a, [...s]])) });
    }
  }
await fh.close();
const score = (r) => (r.levels ?? (r.height ? r.height / 3.5 : 0));
const gaps = rows.filter((r) => r.have.length < 3 || !r.have.includes("general_contractor")).sort((a, b) => score(b) - score(a));
const out = process.argv[2] ?? join(ROOT, "data/focus/area-jimbocho-gaps.json");
writeFileSync(out, JSON.stringify({ center: [cx, cy], radiusKm: R, total: rows.length, gaps }, null, 1) + "\n");
console.log({ 範囲内: rows.length, 薄い建物: gaps.length, out });
for (const r of gaps.slice(0, 120)) console.log(`${r.levels ?? "-"}F ${r.height ?? "-"}m ${r.name ?? "(名前なし)"} ${r.cid} ${r.lat},${r.lng} 有:${r.have.join("/") || "なし"}`);
