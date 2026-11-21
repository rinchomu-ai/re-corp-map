/**
 * PLATEAU（国交省の3D都市モデル）の実測の高さを、地図の OSM 建物（cid）に割り当てる
 *   npx tsx scripts/tiles/plateau-heights.ts <japan-buildings.pmtiles> [--area=shinagawa]
 *
 * - 高さの出典: 3D都市モデル（Project PLATEAU）東京都23区（CityGML 2020年度）の bldg:measuredHeight（航空測量による実測）
 *   を Indigo 社がベクトルタイルにしたもの（https://github.com/indigo-lab/plateau-tokyo23ku-building-mvt-2020）。ライセンス CC BY 4.0
 * - 割り当て方: OSM 建物の代表点（外周の重心）を含む PLATEAU の建物の高さ。含む建物がなければ割り当てない（推測しない）
 * - 取得したタイルは data/ingest/plateau/tiles/ に保存し、2回目以降は再取得しない
 * 出力: public/data/plateau/<area>.json  { heights: { cid: 高さ(m) }, in3d: [区の3Dモデルで描く cid] }
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const ROOT = join(import.meta.dirname, "..", "..");
const UA = process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1";
const PLATEAU_URL = "https://indigo-lab.github.io/plateau-tokyo23ku-building-mvt-2020";

/** 対象範囲（区の範囲を少し広めに取った矩形。隣の区の建物が少し入ってもよい） */
const AREAS: Record<string, { name: string; code: string; bbox: [number, number, number, number] }> = {
  shinagawa: { name: "品川区", code: "13109", bbox: [139.692, 35.582, 139.785, 35.641] },
};

const file = process.argv[2];
const areaKey = process.argv.find((a) => a.startsWith("--area="))?.slice(7) ?? "shinagawa";
const area = AREAS[areaKey];
if (!file || !area) {
  console.error("使い方: npx tsx scripts/tiles/plateau-heights.ts <japan-buildings.pmtiles> [--area=shinagawa]");
  process.exit(1);
}
const [minLon, minLat, maxLon, maxLat] = area.bbox;

const tileX = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z);
const tileY = (lat: number, z: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);
const toLon = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const toLat = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;

type Ring = [number, number][];
interface PBldg {
  h: number;
  /** その区の建物か（建物IDの先頭が区のコード）。区の3Dモデル（LOD2）で描く建物 */
  inArea: boolean;
  rings: Ring[];
  box: [number, number, number, number];
}

// ---- 1. PLATEAU の建物（z16） ----
const PZ = 16;
const cacheDir = join(ROOT, "data/ingest/plateau/tiles");
mkdirSync(cacheDir, { recursive: true });
const plateau: PBldg[] = [];
let fetched = 0;
for (let x = tileX(minLon, PZ); x <= tileX(maxLon, PZ); x++)
  for (let y = tileY(maxLat, PZ); y <= tileY(minLat, PZ); y++) {
    const cache = join(cacheDir, `${PZ}-${x}-${y}.pbf`);
    let buf: Buffer;
    if (existsSync(cache)) buf = readFileSync(cache);
    else {
      const res = await fetch(`${PLATEAU_URL}/${PZ}/${x}/${y}.pbf`, { headers: { "User-Agent": UA } });
      buf = res.ok ? Buffer.from(await res.arrayBuffer()) : Buffer.alloc(0);
      writeFileSync(cache, buf);
      fetched++;
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!buf.length) continue;
    const L = new VectorTile(new Pbf(buf)).layers.bldg;
    if (!L) continue;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      const h = f.properties.measuredHeight;
      if (typeof h !== "number" || !(h > 0)) continue;
      const rings = f.loadGeometry().map((r) => r.map((p) => [toLon(x + p.x / L.extent, PZ), toLat(y + p.y / L.extent, PZ)] as [number, number]));
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const [lo, la] of rings[0] ?? []) {
        a = Math.min(a, lo); b = Math.min(b, la); c = Math.max(c, lo); d = Math.max(d, la);
      }
      plateau.push({ h, inArea: String(f.properties["建物ID"] ?? "").startsWith(`${area.code}-`), rings, box: [a, b, c, d] });
    }
  }
console.log(`PLATEAU: ${plateau.length} 棟（新たに取得したタイル ${fetched} 枚）`);

// 格子で索引
const CELL = 0.001;
const grid = new Map<string, number[]>();
plateau.forEach((p, i) => {
  for (let gx = Math.floor(p.box[0] / CELL); gx <= Math.floor(p.box[2] / CELL); gx++)
    for (let gy = Math.floor(p.box[1] / CELL); gy <= Math.floor(p.box[3] / CELL); gy++) {
      const k = `${gx},${gy}`;
      const v = grid.get(k);
      if (v) v.push(i);
      else grid.set(k, [i]);
    }
});
function inRing(lo: number, la: number, r: Ring) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if (yi > la !== yj > la && lo < ((xj - xi) * (la - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function buildingAt(lo: number, la: number): PBldg | null {
  for (const i of grid.get(`${Math.floor(lo / CELL)},${Math.floor(la / CELL)}`) ?? []) {
    const p = plateau[i];
    if (lo < p.box[0] || lo > p.box[2] || la < p.box[1] || la > p.box[3]) continue;
    // 外周の内側で、穴（2つ目以降の輪）の外側
    if (inRing(lo, la, p.rings[0]) && !p.rings.slice(1).some((r) => inRing(lo, la, r))) return p;
  }
  return null;
}

// ---- 2. 地図の OSM 建物（全国タイル z14）に割り当てる ----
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
const OZ = 14;
const heights: Record<string, number> = {};
/**
 * 区の3Dモデル（2025年度 LOD2）の区画ごとの、そこで描かれる OSM の建物（区画の URI → cid の一覧）。
 * scripts/tiles/plateau-centroids.py が書き出した、区画ごとの建物の代表点が OSM の建物の内側にあれば、その区画で描かれるとする
 * （地図では、その区画の3Dモデルが届いてから OSM の箱を消す）
 */
const in3dTiles: Record<string, string[]> = {};
let in3dCount = 0;
const centroidFile = join(ROOT, "..", "re-corp-map-work", "plateau", areaKey, "centroids.json");
const cGrid = new Map<string, { lo: number; la: number; t: number }[]>();
const tileUris: string[] = [];
if (existsSync(centroidFile)) {
  const cs = JSON.parse(readFileSync(centroidFile, "utf8")) as Record<string, [number, number][]>;
  for (const [uri, pts] of Object.entries(cs)) {
    const t = tileUris.push(uri) - 1;
    for (const [lo, la] of pts) {
      const k = `${Math.floor(lo / CELL)},${Math.floor(la / CELL)}`;
      const v = cGrid.get(k);
      if (v) v.push({ lo, la, t });
      else cGrid.set(k, [{ lo, la, t }]);
    }
  }
} else console.warn(`区画ごとの建物の代表点がありません（${centroidFile}）。先に scripts/tiles/plateau-centroids.py を実行してください`);
/** OSM の建物（外周）の内側にある3Dモデルの建物が、いちばん多く入っている区画 */
function tileOf(ring: Ring): number | null {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [lo, la] of ring) {
    a = Math.min(a, lo); b = Math.min(b, la); c = Math.max(c, lo); d = Math.max(d, la);
  }
  const count = new Map<number, number>();
  for (let gx = Math.floor(a / CELL); gx <= Math.floor(c / CELL); gx++)
    for (let gy = Math.floor(b / CELL); gy <= Math.floor(d / CELL); gy++)
      for (const p of cGrid.get(`${gx},${gy}`) ?? [])
        if (p.lo >= a && p.lo <= c && p.la >= b && p.la <= d && inRing(p.lo, p.la, ring)) count.set(p.t, (count.get(p.t) ?? 0) + 1);
  let best: number | null = null;
  for (const [t, n] of count) if (best === null || n > count.get(best)!) best = t;
  return best;
}
let osmCount = 0;
const seen = new Set<string>();
for (let x = tileX(minLon, OZ); x <= tileX(maxLon, OZ); x++)
  for (let y = tileY(maxLat, OZ); y <= tileY(minLat, OZ); y++) {
    const r = await pm.getZxy(OZ, x, y);
    if (!r) continue;
    const L = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;
    if (!L) continue;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      const cid = String(f.properties.cid);
      if (seen.has(cid)) continue;
      const ring = f.loadGeometry()[0];
      if (!ring?.length) continue;
      // 外周の頂点の平均（タイル境界で切れた建物は、別のタイルでもう一度試す）
      let sx = 0, sy = 0;
      const n = Math.max(1, ring.length - 1);
      for (let k = 0; k < n; k++) {
        sx += ring[k].x;
        sy += ring[k].y;
      }
      const cx = sx / n, cy = sy / n;
      if (cx < 0 || cy < 0 || cx >= L.extent || cy >= L.extent) continue;
      seen.add(cid);
      const lo = toLon(x + cx / L.extent, OZ), la = toLat(y + cy / L.extent, OZ);
      if (lo < minLon || lo > maxLon || la < minLat || la > maxLat) continue;
      osmCount++;
      const pb = buildingAt(lo, la);
      if (pb) heights[cid] = Math.round(pb.h * 10) / 10;
      if (cGrid.size) {
        const t = tileOf(ring.map((p) => [toLon(x + p.x / L.extent, OZ), toLat(y + p.y / L.extent, OZ)] as [number, number]));
        if (t !== null) {
          (in3dTiles[tileUris[t]] ??= []).push(cid);
          in3dCount++;
        }
      }
    }
  }
await fh.close();

const outDir = join(ROOT, "public/data/plateau");
mkdirSync(outDir, { recursive: true });
writeFileSync(
  join(outDir, `${areaKey}.json`),
  JSON.stringify({
    area: area.name,
    bbox: area.bbox,
    source: "3D都市モデル（Project PLATEAU）東京都23区（CityGML 2020年度）bldg:measuredHeight（国土交通省）",
    license: "CC BY 4.0",
    created_at: new Date().toISOString().slice(0, 10),
    heights,
    // 区の3Dモデル（本物の形）の区画ごとに、そこで描く建物。地図では区画が届いたらこれらの箱を消す
    in3dTiles,
  }) + "\n",
);
console.log(`OSM 建物 ${osmCount} 棟のうち ${Object.keys(heights).length} 棟に実測の高さを割り当て、うち ${in3dCount} 棟は${area.name}の3Dモデル（${Object.keys(in3dTiles).length} 区画）で描く`);
