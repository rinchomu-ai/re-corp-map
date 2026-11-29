/**
 * 国土地理院の地図（地理院地図Vector：optimal_bvmap-v1）の注記から、名前のない建物の呼び名を作る
 *   npx tsx scripts/ingest/gsi-anno.ts [--count]
 *
 * 1. 全国の建物の形（japan-buildings.pmtiles）を走査し、タップできるのに名前のない建物がある z16 の区画を集める
 * 2. その区画の地理院タイル（https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/16/x/y.pbf）を取る（12並列・各0.05秒あけ・キャッシュ。地図を見るブラウザと同じくらいの同時数）
 * 3. 建物の注記（vt_code 880〜890：官公署・警察・学校・病院・郵便局・会社・老人ホームなど、673：劇場・会館、422：駅）の点を含む、名前のない建物に呼び名を付ける
 *    （点が建物の形の外なら使わない。1棟に別々の注記が2つ以上あれば、優先度の高い種類の1つ）
 * 出力: data/ingest/osm/gsi-names.json  { cid: { lng, lat, names: [[名前, "name:地理院地図"]] } }（extra-names.ts が合わせる）
 * 出典: 国土地理院「地理院タイル」（https://maps.gsi.go.jp/development/ichiran.html）の注記を加工して作成。規約はユーザー確認済み（2026-11-29）
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { isTappableCandidate } from "../../src/domain/candidateRules";
import { TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "..", "..");
const PM = join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const CACHE = join(ROOT, "../re-corp-map-work/gsi-anno");
mkdirSync(CACHE, { recursive: true });
const UA = "re-corp-map-research/0.1";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 1. 区画を集める
const fh = await open(PM, "r");
const source: Source = {
  getKey: () => PM,
  getBytes: async (offset, length) => {
    const buf = Buffer.alloc(length);
    await fh.read(buf, 0, length, offset);
    return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + length) };
  },
};
const pm = new PMTiles(source);
const h = await pm.getHeader();
const Z = 14;
const lon2x = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat: number, z: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);
const tile2lon = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const tile2lat = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;
const want = new Set<string>();
let unnamedTap = 0, tap = 0, named = 0;
const listFile = join(CACHE, "tiles.json");
if (existsSync(listFile)) for (const k of JSON.parse(readFileSync(listFile, "utf8"))) want.add(k);
else {
  for (let x = lon2x(h.minLon, Z); x <= lon2x(h.maxLon, Z); x++)
    for (let y = lat2y(h.maxLat, Z); y <= lat2y(h.minLat, Z); y++) {
      const r = await pm.getZxy(Z, x, y);
      if (!r) continue;
      const layer = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;
      if (!layer) continue;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        const p = f.properties as Record<string, string | number>;
        const tags = { building: typeof p.building === "string" ? p.building : null, name: typeof p.name === "string" ? p.name : null, height: typeof p.height === "number" ? p.height : null, levels: typeof p.levels === "number" ? p.levels : null };
        const p0 = f.loadGeometry()[0]?.[0];
        if (!p0 || p0.x < 0 || p0.y < 0 || p0.x >= layer.extent || p0.y >= layer.extent) continue;
        if (!isTappableCandidate(tags)) continue;
        tap++;
        if (tags.name) { named++; continue; }
        unnamedTap++;
        const lon = tile2lon(x + p0.x / layer.extent, Z), lat = tile2lat(y + p0.y / layer.extent, Z);
        want.add(`${lon2x(lon, 16)}/${lat2y(lat, 16)}`);
      }
    }
  writeFileSync(listFile, JSON.stringify([...want]));
  console.log(`タップできる建物 ${tap}（名前あり ${named}・なし ${unnamedTap}）→ 取る区画 ${want.size}`);
}
await fh.close();
if (process.argv.includes("--count")) process.exit(0);

// 2. 地理院タイルを取る
const keys = [...want];
let done = 0, fetched = 0, failed = 0;
async function getTile(k: string): Promise<Uint8Array | null> {
  const f = join(CACHE, k.replace("/", "_") + ".pbf");
  // 環境変数 GSI_CACHE_MAX_AGE_DAYS（日数）を指定したときだけ、それより古い区画を取り直す（月1回の更新用）
  const maxAge = Number(process.env.GSI_CACHE_MAX_AGE_DAYS ?? 0) * 86400_000;
  if (existsSync(f) && (!maxAge || Date.now() - statSync(f).mtimeMs < maxAge)) return new Uint8Array(readFileSync(f));
  for (const wait of [0, 30_000, 120_000]) {
    if (wait) await sleep(wait);
    try {
      const res = await fetch(`https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/16/${k}.pbf`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20_000) });
      const b = res.ok ? new Uint8Array(await res.arrayBuffer()) : new Uint8Array();
      writeFileSync(f, b);
      fetched++;
      await sleep(50);
      return b;
    } catch {
      /* 回線切れはやり直す */
    }
  }
  failed++;
  return null;
}
// 3. 注記 → 建物
const tiles = await TileLocator.open(PM);
const RANK: Record<number, number> = { 880: 1, 881: 1, 882: 1, 883: 3, 884: 1, 885: 1, 886: 1, 887: 2, 888: 2, 889: 2, 890: 2, 673: 2, 422: 3 };
const out: Record<string, { lng: number; lat: number; names: [string, string][]; rank: number }> = {};
let annos = 0;
async function work(k: string) {
  const b = await getTile(k);
  done++;
  if (done % 2000 === 0) console.log(`区画 ${done}/${keys.length}（新しく取得 ${fetched}・失敗 ${failed}）名前 ${Object.keys(out).length}`);
  if (!b || !b.length) return;
  let layer;
  try { layer = new VectorTile(new Pbf(b)).layers.Anno; } catch { return; }
  if (!layer) return;
  const [x, y] = k.split("/").map(Number);
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const p = f.properties as Record<string, string | number>;
    const code = Number(p.vt_code), text = String(p.vt_text ?? "").trim();
    if (!RANK[code] || !text || text === "undefined") continue;
    const g = f.loadGeometry()[0]?.[0];
    if (!g) continue;
    annos++;
    const lng = tile2lon(x + g.x / layer.extent, 16), lat = tile2lat(y + g.y / layer.extent, 16);
    const t = await tiles.at(lng, lat, 0);
    if (!t?.exact || !t.cid || t.name) continue;
    const prev = out[t.cid];
    if (prev && prev.rank <= RANK[code]) continue;
    out[t.cid] = { lng, lat, names: [[text, "name:地理院地図"]], rank: RANK[code] };
  }
}
{ let next = 0; await Promise.all(Array.from({ length: 12 }, async () => { while (next < keys.length) await work(keys[next++]); })); }
await tiles.close();
const res = Object.fromEntries(Object.entries(out).map(([c, v]) => [c, { lng: v.lng, lat: v.lat, names: v.names }]));
writeFileSync(join(ROOT, "data/ingest/osm/gsi-names.json"), JSON.stringify({ generated_at: new Date().toISOString(), source: "国土地理院 地理院タイル（地理院地図Vector）の注記を加工して作成", buildings: res }) + "\n");
console.log(`注記 ${annos} → 名前を付けた建物 ${Object.keys(res).length}棟（区画 ${keys.length}・失敗 ${failed}）`);
