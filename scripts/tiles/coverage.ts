/**
 * 参考情報（企業関係の候補）のカバー率を、建物の規模・種類・地域別に実測する
 *   npx tsx scripts/tiles/coverage.ts <japan-buildings.pmtiles>
 * 出力: data/reports/hint-coverage.json
 *
 * 「どの種類の建物がどれだけ埋まっていないか」を見て、次に足す情報源を決めるためのもの。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { isTappableCandidate } from "../../src/domain/candidateRules";
import type { HintsIndexFile } from "../../src/domain/hints";

const ROOT = join(import.meta.dirname, "..", "..");
const file = process.argv[2];
const ix = JSON.parse(readFileSync(join(ROOT, "public/data/hints/index.json"), "utf8")) as HintsIndexFile;
const covered = new Map<string, { strong: boolean; roles: Set<string> }>();
for (const [cid, [, , , , items]] of Object.entries(ix.buildings))
  covered.set(cid, { strong: items.some(([, , , s]) => ix.sources[s] !== "osm"), roles: new Set(items.map(([, r]) => ix.roles[r][0])) });

const fh = await open(file, "r");
const source: Source = {
  getKey: () => file,
  getBytes: async (offset, length) => {
    const buf = Buffer.alloc(length);
    await fh.read(buf, 0, length, offset);
    return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + length) };
  },
};
const pm = new PMTiles(source);
const h = await pm.getHeader();
const Z = 14;
const n = 2 ** Z;
const lon2x = (lon: number) => Math.floor(((lon + 180) / 360) * n);
const lat2y = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
const tileLon = (x: number) => (x / n) * 360 - 180;
const tileLat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;

type Bucket = { total: number; covered: number; strong: number; operator: number; gc: number };
const buckets = new Map<string, Bucket>();
const add = (key: string, cov: { strong: boolean; roles: Set<string> } | undefined) => {
  let b = buckets.get(key);
  if (!b) buckets.set(key, (b = { total: 0, covered: 0, strong: 0, operator: 0, gc: 0 }));
  b.total++;
  if (!cov) return;
  b.covered++;
  if (cov.strong) b.strong++;
  if (cov.roles.has("operator")) b.operator++;
  if (cov.roles.has("general_contractor")) b.gc++;
};
const OFFICE = new Set(["commercial", "office", "retail", "hotel", "industrial", "warehouse", "supermarket", "mall", "department_store"]);
const HOME = new Set(["apartments", "residential", "dormitory", "house"]);
const tokyo = { w: 139.56, e: 139.92, s: 35.52, n: 35.82 };

const t0 = Date.now();
for (let x = lon2x(h.minLon); x <= lon2x(h.maxLon); x++)
  for (let y = lat2y(h.maxLat); y <= lat2y(h.minLat); y++) {
    const r = await pm.getZxy(Z, x, y);
    if (!r) continue;
    const L = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;
    if (!L) continue;
    const lon = tileLon(x + 0.5);
    const lat = tileLat(y + 0.5);
    const inTokyo = lon >= tokyo.w && lon <= tokyo.e && lat >= tokyo.s && lat <= tokyo.n;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      const p = f.properties as Record<string, unknown>;
      const t = {
        building: typeof p.building === "string" ? p.building : null,
        name: typeof p.name === "string" ? p.name : null,
        height: typeof p.height === "number" ? p.height : null,
        levels: typeof p.levels === "number" ? p.levels : null,
      };
      if (!isTappableCandidate(t)) continue;
      // タイル境界をまたぐ建物の二重計上を避ける（最初の頂点がこのタイル内のものだけ数える）
      const p0 = f.loadGeometry()[0]?.[0];
      if (!p0 || p0.x < 0 || p0.y < 0 || p0.x >= L.extent || p0.y >= L.extent) continue;
      const cov = covered.get(String(p.cid));
      const lv = t.levels ?? (t.height ? t.height / 3.3 : null);
      const size = lv == null ? "規模不明" : lv >= 20 ? "超高層（20階以上）" : lv >= 10 ? "高層（10〜19階）" : lv >= 5 ? "中層（5〜9階）" : "低層（4階以下）";
      const kind = t.building && OFFICE.has(t.building) ? "オフィス・商業・ホテル等" : t.building && HOME.has(t.building) ? "マンション等" : "種類不明・その他";
      add("全国", cov);
      add(`規模:${size}`, cov);
      add(`種類:${kind}`, cov);
      add(`名前:${t.name ? "あり" : "なし"}`, cov);
      if (lv != null && lv >= 10) add(`10階以上×種類:${kind}`, cov);
      // 10階以上、または高さ30m以上（2026-11-25 ユーザーの問い）
      if ((t.levels ?? 0) >= 10 || (t.height ?? 0) >= 30) add("10階以上または高さ30m以上", cov);
      if (inTokyo) {
        add("東京23区", cov);
        add(`東京23区×規模:${size}`, cov);
      }
    }
  }
await fh.close();

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const rows = [...buckets].map(([k, b]) => ({ bucket: k, ...b, covered_pct: pct(b.covered, b.total), strong_pct: pct(b.strong, b.total) }));
mkdirSync(join(ROOT, "data/reports"), { recursive: true });
writeFileSync(join(ROOT, "data/reports/hint-coverage.json"), JSON.stringify({ measured_at: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), hint_buildings: covered.size, rows }, null, 2) + "\n");
console.table(rows.map((r) => ({ 区分: r.bucket, 候補: r.total, 情報あり: r.covered, "率%": r.covered_pct, "OSM以外%": r.strong_pct, 施工: r.gc })));
