/**
 * 新橋駅周辺（新橋・汐留・西新橋・内幸町の一部）の建物と、入っている関係の数を一覧にする
 *   npx tsx scripts/focus/area-shimbashi-gaps.mjs
 * 中心 139.7583,35.6663 半径0.8km。浜松町駅寄り（緯度35.6605未満）は別セッション担当なので除外。
 * 出力: data/focus/area-shimbashi-gaps.json（関係の少ない順→階数・高さの大きい順）
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { poiLabel } from "../../src/domain/poiNames";
import { isTappableCandidate } from "../../src/domain/candidateRules";

const ROOT = join(import.meta.dirname, "..", "..");
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const [cx, cy] = [139.7583, 35.6663];
const R = 0.8, MIN_LAT = 35.6605;
const hints = JSON.parse(readFileSync(join(ROOT, "data/ingest/hints-full.json"), "utf8"));
const research = JSON.parse(readFileSync(join(ROOT, "data/focus/research.json"), "utf8")).buildings;
const poiPath = join(ROOT, "data/ingest/osm/poi-names.json");
const poiNames = existsSync(poiPath) ? JSON.parse(readFileSync(poiPath, "utf8")).buildings : {};
const fh = await open(TILES, "r");
const pm = new PMTiles({ getKey: () => TILES, getBytes: async (o, l) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } });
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
      const t = { building: p.building ?? null, name: p.name ?? null, height: p.height ?? null, levels: p.levels ?? null };
      if (seen.has(cid) || !isTappableCandidate(t)) continue;
      const g = f.loadGeometry()[0][0];
      const lng = ((x + g.x / L.extent) / n) * 360 - 180;
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + g.y / L.extent)) / n))) * 180) / Math.PI;
      if (Math.hypot((lng - cx) * Math.cos((cy * Math.PI) / 180), lat - cy) * 111 > R || lat < MIN_LAT) continue;
      seen.add(cid);
      const h = hints.buildings[cid], roles = {};
      for (const it of h?.items ?? []) (roles[it.role] ??= []).includes(it.company) || roles[it.role].push(it.company);
      for (const it of research[cid]?.relations ?? []) (roles[it.role] ??= []).includes(it.company) || roles[it.role].push(it.company);
      rows.push({ cid, name: t.name ?? h?.building_label ?? poiLabel(poiNames[cid]?.pois)?.label ?? null, levels: t.levels, height: t.height, lat: +lat.toFixed(5), lng: +lng.toFixed(5), nroles: Object.keys(roles).length, roles, researched: research[cid]?.checked_at ?? null, unknown: research[cid]?.unknown ?? [] });
    }
  }
await fh.close();
const size = (r) => Math.max(r.levels ?? 0, (r.height ?? 0) / 3.5);
rows.sort((a, b) => a.nroles - b.nroles || size(b) - size(a));
writeFileSync(join(ROOT, "data/focus/area-shimbashi-gaps.json"), JSON.stringify(rows, null, 1) + "\n");
console.log({ 建物: rows.length, 関係なし: rows.filter((r) => !r.nroles).length, 関係1_2: rows.filter((r) => r.nroles && r.nroles <= 2).length, 主要: rows.filter((r) => size(r) >= 10).length });
