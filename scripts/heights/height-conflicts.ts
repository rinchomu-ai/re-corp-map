/**
 * 階数と高さが明らかに矛盾する建物（「4 m（実測・PLATEAU）（9階）」など）を全国から抽出し、直せるものを直す
 *   node --max-old-space-size=6000 --import tsx scripts/heights/height-conflicts.ts [japan-buildings.pmtiles]
 * 2026-12-09 ユーザー指摘。
 *
 * 出どころ：PLATEAU 実測（public/data/plateau/*.json）・OSM の height/levels（全国タイル）・資料の階数高さ（public/data/heights/text.json）・Wikidata の階数（data/ingest/osm/tall-info.json）
 * 判定（高さ÷階数。地上階数 3 以上だけ見る）：低すぎ＝2.2 m 未満／高すぎ＝6 m 超（階数4以上）。地下階数は見ない
 * 自動で直す（public/data/heights/fix.json）＝実測（PLATEAU）を使わない：
 *   実測が低すぎで、階数が2つ以上の出どころで一致している（OSM の階数＝資料の階数＝Wikidata の階数のどれか2つ）か、OSM の高さタグが階数と合っている
 *   → 地図・カードは OSM の高さ、なければ階数×3.3m になる（指摘で直した値は src/domain/plateau.ts の外・実行時に常に優先されるので上書きしない）
 * 管理者が決める一覧（data/curated/height-conflicts.json）＝上で直せなかった矛盾
 */
import { open } from "node:fs/promises";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { classifyConflict, type HeightSources } from "../../src/domain/heightConflict";

const ROOT = join(import.meta.dirname, "..", "..");
const file = process.argv[2] ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const Z = 14;

const text = JSON.parse(readFileSync(join(ROOT, "public/data/heights/text.json"), "utf8")).heights as Record<string, (number | null)[]>;
const wd = existsSync(join(ROOT, "data/ingest/osm/tall-info.json"))
  ? (JSON.parse(readFileSync(join(ROOT, "data/ingest/osm/tall-info.json"), "utf8")).buildings as Record<string, { floors: number | null }>)
  : {};

// 1) 全国タイル：OSM の階数・高さ・名前・位置（階数3以上か高さがある建物だけ覚える）
type Row = { name: string; type: string; osmH: number | null; osmL: number | null; lng: number; lat: number };
const rows = new Map<string, Row>();
const fh = await open(file, "r");
const source: Source = { getKey: () => file, getBytes: async (o, l) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } };
const pm = new PMTiles(source);
const hd = await pm.getHeader();
const lon2x = (lon: number) => Math.floor(((lon + 180) / 360) * 2 ** Z);
const lat2y = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** Z);
const tl = (x: number) => (x / 2 ** Z) * 360 - 180;
const tt = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** Z))) * 180) / Math.PI;
let scanned = 0;
for (let x = lon2x(hd.minLon); x <= lon2x(hd.maxLon); x++)
  for (let y = lat2y(hd.maxLat); y <= lat2y(hd.minLat); y++) {
    const t = await pm.getZxy(Z, x, y);
    if (!t?.data) continue;
    let buf = Buffer.from(t.data);
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
    const L = new VectorTile(new Pbf(buf)).layers.building;
    if (!L) continue;
    scanned++;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      const p = f.properties as Record<string, unknown>;
      const lv = typeof p.levels === "number" ? p.levels : null;
      const h = typeof p.height === "number" ? p.height : null;
      const cid = String(p.cid ?? "");
      if (!cid || (lv === null && h === null && !text[cid])) continue;
      if (!((lv ?? 0) >= 3 || text[cid] || wd[cid])) continue;
      const g = f.loadGeometry()[0]?.[0];
      if (!g || g.x < 0 || g.y < 0 || g.x >= L.extent || g.y >= L.extent) continue; // 境界またぎの二重を避ける（最初の頂点がこのタイル内のもの）
      rows.set(cid, { name: String(p.name ?? "").trim(), type: String(p.building ?? ""), osmH: h, osmL: lv, lng: tl(x + g.x / L.extent), lat: tt(y + g.y / L.extent) });
    }
  }
console.log({ tiles: scanned, kept: rows.size });

// 2) PLATEAU 実測と合わせて判定
const PL = join(ROOT, "public/data/plateau");
const fix: string[] = [];
/** 航空写真で、実測の値が隣の塔のものと分かった建物（2026-12-23。way/1254491574＝豊洲ザ・ツインの間の庭と低い建物に 172.1m が入っていた） */
const HAND_FIX = ["way/1254491574"];
const manual: unknown[] = [];
const kinds: Record<string, number> = {};
const bump = (k: string) => (kinds[k] = (kinds[k] ?? 0) + 1);
let plateauChecked = 0;
const seen = new Set<string>();
const judge = (cid: string, plateau: number | null) => {
  const r = rows.get(cid);
  const tx = text[cid];
  if (!r && !tx) return;
  seen.add(cid);
  const s: HeightSources = {
    plateau,
    osmHeight: r?.osmH ?? null,
    osmLevels: r?.osmL ?? null,
    textHeight: tx?.[0] ?? null,
    textLevels: tx?.[1] ?? null,
    wdLevels: wd[cid]?.floors ?? null,
  };
  const c = classifyConflict(s);
  if (!c) return;
  bump(c.kind);
  if (c.autoFix) fix.push(cid);
  else if (!r?.name) bump(`${c.kind}:名前なし`);
  else
    manual.push({ cid, name: r?.name || null, lng: r ? +r.lng.toFixed(6) : null, lat: r ? +r.lat.toFixed(6) : null, building: r?.type || null, ...s, basement: tx?.[2] ?? null, kind: c.kind, ratio: c.ratio, reason: c.reason });
};
for (const f of readdirSync(PL).filter((f) => f.endsWith(".json") && f !== "index.json" && !f.startsWith("index"))) {
  const hs = (JSON.parse(readFileSync(join(PL, f), "utf8")).heights ?? {}) as Record<string, number>;
  for (const [cid, h] of Object.entries(hs)) {
    if (!(h > 0 && h < 700)) continue;
    plateauChecked++;
    if (rows.has(cid) || text[cid]) judge(cid, h);
  }
}
// 国のデータに混ざっていた仮の値（熱海の 112.8m など。data/curated/height-placeholders.json。2026-12-31）
const placeholders = JSON.parse(readFileSync(join(ROOT, "data/curated/height-placeholders.json"), "utf8"));
for (const g of placeholders.groups as { cids: string[] }[]) fix.push(...g.cids);
fix.push(...((placeholders.hand ?? []) as string[]));
// PLATEAU 実測がない建物（OSM の高さ×OSM の階数など）
for (const cid of new Set([...rows.keys(), ...Object.keys(text)])) if (!seen.has(cid)) judge(cid, null);

const stat = { generated_at: new Date().toISOString(), plateauChecked, autoFixed: fix.length, manual: manual.length, kinds };
console.log(stat);
writeFileSync(join(ROOT, "public/data/heights/fix.json"), JSON.stringify({ note: "階数と矛盾する PLATEAU 実測を使わない建物（scripts/heights/height-conflicts.ts）。指摘で直した高さ・階数が常に優先", created_at: new Date().toISOString().slice(0, 10), cids: [...new Set([...fix, ...HAND_FIX])].sort() }) + "\n");
(manual as { ratio: number }[]).sort((a, b) => a.ratio - b.ratio);
{ const o = JSON.stringify({ ...stat, items: manual }) + "\n"; writeFileSync(join(ROOT, "data/curated/height-conflicts.json"), o); writeFileSync(join(ROOT, "public/data/heights/conflicts.json"), o); }
await fh.close();
