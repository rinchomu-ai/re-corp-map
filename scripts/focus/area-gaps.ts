/**
 * 重点エリアの「埋まり具合」と未入力の建物一覧を作る
 *   npx tsx scripts/focus/area-gaps.ts [--area=tokyo-station]
 * 出力: data/focus/<area>.json（機械用）, data/focus/<area>.txt（人が見る一覧）
 *
 * 重点エリアでは「10階以上（または高さ35m以上）の建物」を主要ビルとして、運営・施工・所有（REIT は持分も）の
 * どれが入っているかを1棟ずつ記録する。調べた結果「公開情報では分からない」も記録し、未調査と区別する。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { PMTiles, type Source } from "pmtiles";
import { poiLabel, type Poi } from "../../src/domain/poiNames";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { isTappableCandidate } from "../../src/domain/candidateRules";
import type { HintsFile } from "../../src/domain/hints";

const ROOT = join(import.meta.dirname, "..", "..");
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
export const AREAS: Record<string, { label: string; center: [number, number]; radiusKm: number; boundary?: string; rowsMinLevels?: number }> = {
  "tokyo-station": { label: "東京駅周辺（半径1km：丸の内・大手町・八重洲・日本橋の一部）", center: [139.7671, 35.6812], radiusKm: 1.0 },
  "roppongi-toranomon": { label: "六本木・虎ノ門（半径1.2km）", center: [139.7425, 35.6640], radiusKm: 1.2 },
  shibuya: { label: "渋谷駅周辺（半径1km）", center: [139.7016, 35.658], radiusKm: 1.0 },
  shinjuku: { label: "西新宿・新宿駅周辺（半径1.2km）", center: [139.6935, 35.6905], radiusKm: 1.2 },
  shinagawa: { label: "品川駅周辺（半径1km：港南・高輪）", center: [139.7395, 35.6290], radiusKm: 1.0 },
  // 市全域：data/focus/boundaries/<name>.geojson（OSMの行政界）の内側だけを数える。radiusKm は境界を覆う範囲の目安
  tokyo: { label: "東京都全域（島しょ部を除く、OSMの行政界）", center: [139.42, 35.69], radiusKm: 48, boundary: "tokyo", rowsMinLevels: 5 },
  // 関東6県（2026-11-16 ユーザー指示「関東全域」。マンション照合のため5階以上を一覧に出す）
  kanagawa: { label: "神奈川県全域（OSMの行政界）", center: [139.39, 35.32], radiusKm: 50, boundary: "kanagawa", rowsMinLevels: 5 },
  saitama: { label: "埼玉県全域（OSMの行政界）", center: [139.31, 36.02], radiusKm: 55, boundary: "saitama", rowsMinLevels: 5 },
  chiba: { label: "千葉県全域（OSMの行政界）", center: [140.32, 35.36], radiusKm: 95, boundary: "chiba", rowsMinLevels: 5 },
  ibaraki: { label: "茨城県全域（OSMの行政界）", center: [140.36, 36.34], radiusKm: 75, boundary: "ibaraki", rowsMinLevels: 5 },
  tochigi: { label: "栃木県全域（OSMの行政界）", center: [139.81, 36.68], radiusKm: 60, boundary: "tochigi", rowsMinLevels: 5 },
  gunma: { label: "群馬県全域（OSMの行政界）", center: [139.03, 36.52], radiusKm: 70, boundary: "gunma", rowsMinLevels: 5 },
  numazu: { label: "沼津市全域（OSMの行政界）", center: [138.7797, 35.0712], radiusKm: 17, boundary: "numazu" },
  nagasaki: { label: "長崎駅周辺（半径1.2km：大黒町・出島・浜町の一部）", center: [129.8697, 32.7503], radiusKm: 1.2 },
};
// 関東の外の40道府県（2026-11-20 ユーザー指示「全国規模で」。マンション照合のため5階以上を一覧に出す）。scripts/focus/condo-japan-setup.mjs が作る
const prefsJapanPath = join(ROOT, "data/focus/prefs-japan.json");
if (existsSync(prefsJapanPath))
  for (const [k, p] of Object.entries(JSON.parse(readFileSync(prefsJapanPath, "utf8")).prefs as Record<string, { pref: string; center: [number, number]; radiusKm: number }>))
    AREAS[k] ??= { label: `${p.pref}全域（OSMの行政界）`, center: p.center, radiusKm: p.radiusKm, boundary: k, rowsMinLevels: 5 };
const areaKey = process.argv.find((a) => a.startsWith("--area="))?.split("=")[1] ?? "tokyo-station";
const area = AREAS[areaKey];

const hints = JSON.parse(readFileSync(join(ROOT, "data/ingest/hints-full.json"), "utf8")) as HintsFile;
/** 調査メモ（人・Claude が調べた結果。「公開情報では不明」もここに残す） */
const notesPath = join(ROOT, `data/focus/${areaKey}-notes.json`);
const notes: Record<string, { checked_at: string; result: string }> = existsSync(notesPath) ? JSON.parse(readFileSync(notesPath, "utf8")) : {};
// 個別調査（data/focus/research.json）で「調べたが公開資料で確認できなかった」役割もメモとして出す
const researchPath = join(ROOT, "data/focus/research.json");
if (existsSync(researchPath))
  for (const [cid, r] of Object.entries(JSON.parse(readFileSync(researchPath, "utf8")).buildings as Record<string, { checked_at: string; unknown?: string[]; memo?: string }>))
    if (r.unknown?.length || r.memo)
      notes[cid] ??= { checked_at: r.checked_at, result: `調査済み（${r.checked_at}）${r.unknown?.length ? `：${r.unknown.map((u) => ({ owner: "所有", general_contractor: "施工", operator: "運営", developer: "開発" })[u] ?? u).join("・")}は公開資料で確認できず` : ""}${r.memo ? `。${r.memo}` : ""}` };

// 名前のない建物は、中にある施設（OSM の点）の名前で呼ぶ（scripts/ingest/poi-names.ts の出力）
const poiPath = join(ROOT, "data/ingest/osm/poi-names.json");
const poiNames: Record<string, { pois: Poi[] }> = existsSync(poiPath) ? JSON.parse(readFileSync(poiPath, "utf8")).buildings : {};

const fh = await open(TILES, "r");
const src: Source = {
  getKey: () => TILES,
  getBytes: async (o, l) => {
    const b = Buffer.alloc(l);
    await fh.read(b, 0, l, o);
    return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) };
  },
};
const pm = new PMTiles(src);
const n = 2 ** 14;
const lon2x = (x: number) => Math.floor(((x + 180) / 360) * n);
const lat2y = (y: number) => Math.floor(((1 - Math.asinh(Math.tan((y * Math.PI) / 180)) / Math.PI) / 2) * n);
const [cx, cy] = area.center;
const dLng = area.radiusKm / (111 * Math.cos((cy * Math.PI) / 180));
const dLat = area.radiusKm / 111;
type Ring = [number, number][];
const polys: Ring[][] = [];
if (area.boundary) {
  const g = JSON.parse(readFileSync(join(ROOT, `data/focus/boundaries/${area.boundary}.geojson`), "utf8")).geometry;
  for (const poly of g.type === "Polygon" ? [g.coordinates] : g.coordinates) polys.push(poly);
}
const inRing = (x: number, y: number, r: Ring) => {
  let c = false;
  for (let i = 0, k = r.length - 1; i < r.length; k = i++) if (r[i][1] > y !== r[k][1] > y && x < ((r[k][0] - r[i][0]) * (y - r[i][1])) / (r[k][1] - r[i][1]) + r[i][0]) c = !c;
  return c;
};
const inArea = (x: number, y: number) =>
  polys.length ? polys.some((poly) => inRing(x, y, poly[0]) && !poly.slice(1).some((h) => inRing(x, y, h))) : Math.hypot((x - cx) * Math.cos((cy * Math.PI) / 180), y - cy) * 111 <= area.radiusKm;

type Row = { cid: string; name: string | null; levels: number | null; height: number | null; major: boolean; lng: number; lat: number; roles: Record<string, string[]>; share: string | null; note: string | null };
const rows: Row[] = [];
const seen = new Set<string>();
for (let x = lon2x(cx - dLng); x <= lon2x(cx + dLng); x++)
  for (let y = lat2y(cy + dLat); y <= lat2y(cy - dLat); y++) {
    const r = await pm.getZxy(14, x, y);
    if (!r) continue;
    const L = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;
    if (!L) continue;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      const p = f.properties as Record<string, unknown>;
      const cid = String(p.cid);
      const t = { building: (p.building as string) ?? null, name: (p.name as string) ?? null, height: (p.height as number) ?? null, levels: (p.levels as number) ?? null };
      if (seen.has(cid) || !isTappableCandidate(t)) continue;
      const g = f.loadGeometry()[0][0];
      const lng = ((x + g.x / L.extent) / n) * 360 - 180;
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + g.y / L.extent)) / n))) * 180) / Math.PI;
      if (!inArea(lng, lat)) continue;
      seen.add(cid);
      const h = hints.buildings[cid];
      const roles: Record<string, string[]> = {};
      let share: string | null = null;
      for (const it of h?.items ?? []) {
        (roles[it.role] ??= []).includes(it.company) || roles[it.role].push(it.company);
        if (it.ownership?.building_share_pct != null) share = `${it.company} ${it.ownership.building_share_pct}%`;
      }
      rows.push({ cid, name: t.name ?? h?.building_label ?? poiLabel(poiNames[cid]?.pois)?.label ?? null, levels: t.levels, height: t.height, major: (t.levels ?? 0) >= 10 || (t.height ?? 0) >= 35, lng, lat, roles, share, note: notes[cid]?.result ?? null });
    }
  }
await fh.close();

const has = (r: Row, ...rs: string[]) => rs.some((x) => r.roles[x]?.length);
const major = rows.filter((r) => r.major);
const stat = (list: Row[]) => ({
  buildings: list.length,
  any: list.filter((r) => Object.keys(r.roles).length).length,
  operator_or_owner: list.filter((r) => has(r, "operator", "owner", "developer")).length,
  general_contractor: list.filter((r) => has(r, "general_contractor")).length,
  checked_unknown: list.filter((r) => !Object.keys(r.roles).length && r.note).length,
});
const summary = { area: area.label, measured_at: new Date().toISOString(), all: stat(rows), major: stat(major) };
mkdirSync(join(ROOT, "data/focus"), { recursive: true });
// 広域（東京都全域など）は件数が多くファイルが大きくなるため、保存する行を一定の階数以上に絞る（集計は全件）
const minL = area.rowsMinLevels;
const savedRows = minL ? rows.filter((r) => (r.levels ?? 0) >= minL || r.major || Object.keys(r.roles).length > 0 || r.note) : rows;
writeFileSync(join(ROOT, `data/focus/${areaKey}.json`), (minL ? JSON.stringify({ ...summary, rows_saved: savedRows.length, rows: savedRows }) : JSON.stringify({ ...summary, rows }, null, 1)) + "\n");

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 1000) / 10}%` : "-");
const L: string[] = [];
L.push(`${area.label}　重点エリアの埋まり具合（${summary.measured_at.slice(0, 10)}）`);
L.push("");
L.push(`主要ビル（10階以上または高さ35m以上）${major.length}棟`);
L.push(`  何らかの企業情報あり ${summary.major.any}棟（${pct(summary.major.any, major.length)}）`);
L.push(`  運営・所有・開発のどれか ${summary.major.operator_or_owner}棟（${pct(summary.major.operator_or_owner, major.length)}）`);
L.push(`  施工会社 ${summary.major.general_contractor}棟（${pct(summary.major.general_contractor, major.length)}）`);
L.push(`タップできる建物すべて ${rows.length}棟　企業情報あり ${summary.all.any}棟（${pct(summary.all.any, rows.length)}）`);
L.push("");
L.push("■ 主要ビル（運営・所有／施工の両方がそろっていないもの）");
for (const r of major.sort((a, b) => (b.levels ?? 0) - (a.levels ?? 0))) {
  const ok1 = has(r, "operator", "owner", "developer");
  const ok2 = has(r, "general_contractor");
  if (ok1 && ok2) continue;
  L.push(`  ${ok1 ? "○" : "×"}運営・所有 ${ok2 ? "○" : "×"}施工　${r.name ?? "（名前なし）"}　${r.levels ? `${r.levels}階` : ""}${r.height ? ` ${r.height}m` : ""}　${r.cid}　${r.lat.toFixed(5)},${r.lng.toFixed(5)}${r.note ? `　メモ：${r.note}` : ""}`);
}
writeFileSync(join(ROOT, `data/focus/${areaKey}.txt`), L.join("\r\n") + "\r\n");
console.log(summary);
