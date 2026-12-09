/**
 * 原宿駅周辺（神宮前・表参道・明治通り沿い、中心 139.7027,35.6702 半径1km）の建物を洗い出し、
 * 関係（施工・開発・所有・運営・管理・設計）が空か少ないものを大きい順に並べる。
 *   node scripts/focus/area-harajuku-gaps.mjs
 * 出力: data/focus/area-harajuku-gaps.txt（人が見る一覧）・area-harajuku-gaps.json（機械用）
 * 既存の area-gaps.ts は書き換えず、同じタイル（japan-buildings.pmtiles）と hints-full.json・research.json・pending を読むだけ。
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const ROOT = join(import.meta.dirname, "..", "..");
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const center = [139.7027, 35.6702];
const radiusKm = 1.0;
const ROLES = ["developer", "owner", "operator", "property_manager", "general_contractor", "designer"];

const hints = JSON.parse(readFileSync(join(ROOT, "data/ingest/hints-full.json"), "utf8"));
const research = JSON.parse(readFileSync(join(ROOT, "data/focus/research.json"), "utf8")).buildings;
// 他の pending（未合流）も「既にある」とみなす
const pend = {};
const pdir = join(ROOT, "data/focus/pending");
for (const f of readdirSync(pdir)) {
  if (!f.endsWith(".json") || f.startsWith("area-harajuku")) continue;
  try {
    const j = JSON.parse(readFileSync(join(pdir, f), "utf8"));
    for (const [cid, b] of Object.entries(j)) for (const r of b?.relations ?? []) ((pend[cid] ??= new Set())).add(r.role);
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
const [cx, cy] = center;
const dLng = radiusKm / (111 * Math.cos((cy * Math.PI) / 180));
const dLat = radiusKm / 111;
const inArea = (x, y) => Math.hypot((x - cx) * Math.cos((cy * Math.PI) / 180), y - cy) * 111 <= radiusKm;

const rows = [];
const seen = new Set();
for (let x = lon2x(cx - dLng); x <= lon2x(cx + dLng); x++)
  for (let y = lat2y(cy + dLat); y <= lat2y(cy - dLat); y++) {
    const r = await pm.getZxy(14, x, y);
    if (!r) continue;
    const L = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;
    if (!L) continue;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      const p = f.properties;
      const cid = String(p.cid);
      if (seen.has(cid)) continue;
      const g = f.loadGeometry()[0][0];
      const lng = ((x + g.x / L.extent) / n) * 360 - 180;
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + g.y / L.extent)) / n))) * 180) / Math.PI;
      if (!inArea(lng, lat)) continue;
      // 渋谷駅周辺（139.7016,35.658 半径1km）は渋谷担当のセッションに任せる
      if (Math.hypot((lng - 139.7016) * Math.cos((cy * Math.PI) / 180), lat - 35.658) * 111 <= 1.0) continue;
      seen.add(cid);
      const h = hints.buildings[cid];
      const name = p.name ?? h?.building_label ?? null;
      const levels = p.levels ?? null;
      const height = p.height ?? null;
      if (!name && (levels ?? 0) < 5) continue;
      const roles = new Set();
      for (const it of h?.items ?? []) roles.add(it.role);
      for (const x2 of research[cid]?.relations ?? []) roles.add(x2.role);
      for (const x2 of pend[cid] ?? []) roles.add(x2);
      const have = ROLES.filter((r2) => roles.has(r2));
      const score = (levels ?? 0) * 3 + (height ?? 0) + (name ? 20 : 0);
      rows.push({ cid, name, levels, height, lng: +lng.toFixed(5), lat: +lat.toFixed(5), have, missing: ROLES.filter((r2) => !roles.has(r2)), researched: !!research[cid], score });
    }
  }
await fh.close();
writeFileSync(join(ROOT, "data/focus/area-harajuku-all.json"), JSON.stringify(rows, null, 1) + "\n");
const gaps = rows.filter((r) => r.have.length < 3).sort((a, b) => b.score - a.score);
writeFileSync(join(ROOT, "data/focus/area-harajuku-gaps.json"), JSON.stringify(gaps, null, 1) + "\n");
const L = [`原宿駅周辺（半径1km）建物 ${rows.length}棟（名前ありか5階以上）／関係が3役割未満 ${gaps.length}棟`];
for (const r of gaps) L.push(`${r.name ?? "（名前なし）"}\t${r.levels ?? ""}階 ${r.height ?? ""}m\t有:${r.have.join(",")}\t${r.cid}\t${r.lat},${r.lng}${r.researched ? "\t調査済" : ""}`);
writeFileSync(join(ROOT, "data/focus/area-harajuku-gaps.txt"), L.join("\n") + "\n");
console.log(L.slice(0, 1).join(""));
