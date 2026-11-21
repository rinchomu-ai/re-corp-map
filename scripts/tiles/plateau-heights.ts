/**
 * PLATEAU（国交省の3D都市モデル）の実測の高さを、地図の OSM 建物（cid）に割り当てる
 *   npx tsx scripts/tiles/plateau-heights.ts <japan-buildings.pmtiles> [--area=shinagawa]
 *
 * - 高さの出典: 3D都市モデル（Project PLATEAU）東京都23区（CityGML 2020年度）の bldg:measuredHeight（航空測量による実測）
 *   を Indigo 社がベクトルタイルにしたもの（https://github.com/indigo-lab/plateau-tokyo23ku-building-mvt-2020）。ライセンス CC BY 4.0
 * - 割り当て方: OSM 建物の代表点（外周の重心）を含む PLATEAU の建物の高さ。含む建物がなければ割り当てない（推測しない）
 * - 取得したタイルは data/ingest/plateau/tiles/ に保存し、2回目以降は再取得しない
 * 出力: public/data/plateau/<area>.json  { heights: { cid: 高さ(m) } }
 *       public/data/plateau/<area>-extra.geojson  区内の PLATEAU の建物のうち、地図（OSM）にないもの
 *         （どの OSM の建物とも対応せず、代表点が OSM の建物の内側にもないもの。OSM で数棟が1つに描かれている所に重ねないため）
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
  /** PLATEAU の建物ID（例 13109-bldg-12345）。タイルの境目で切れた建物は、同じIDで複数に分かれる */
  id: string;
  h: number;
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
      plateau.push({ id: String(f.properties["建物ID"] ?? ""), h, rings, box: [a, b, c, d] });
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
/** OSM の建物と対応した PLATEAU の建物ID */
const matchedIds = new Set<string>();
/** OSM の建物の外周（代表点が OSM の建物の内側にあるかを調べるため） */
const osmRings: { ring: Ring; box: [number, number, number, number] }[] = [];
const osmGrid = new Map<string, number[]>();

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
      const ring = f.loadGeometry()[0];
      if (!ring?.length) continue;
      {
        // OSM の建物の外周を覚える（タイルの境目で切れた建物は、切れた分ごと）
        const r = ring.map((p) => [toLon(x + p.x / L.extent, OZ), toLat(y + p.y / L.extent, OZ)] as [number, number]);
        let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
        for (const [lo, la] of r) {
          a = Math.min(a, lo); b = Math.min(b, la); c = Math.max(c, lo); d = Math.max(d, la);
        }
        const k = osmRings.push({ ring: r, box: [a, b, c, d] }) - 1;
        for (let gx = Math.floor(a / CELL); gx <= Math.floor(c / CELL); gx++)
          for (let gy = Math.floor(b / CELL); gy <= Math.floor(d / CELL); gy++) {
            const key = `${gx},${gy}`;
            const v = osmGrid.get(key);
            if (v) v.push(k);
            else osmGrid.set(key, [k]);
          }
      }
      if (seen.has(cid)) continue;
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
      if (pb) {
        heights[cid] = Math.round(pb.h * 10) / 10;
        matchedIds.add(pb.id);
      }
    }
  }
await fh.close();

const outDir = join(ROOT, "public/data/plateau");
mkdirSync(outDir, { recursive: true });

// ---- 3. 区内の PLATEAU の建物のうち、地図（OSM）にないもの ----
const inOsm = (lo: number, la: number) =>
  (osmGrid.get(`${Math.floor(lo / CELL)},${Math.floor(la / CELL)}`) ?? []).some((k) => {
    const o = osmRings[k];
    return lo >= o.box[0] && lo <= o.box[2] && la >= o.box[1] && la <= o.box[3] && inRing(lo, la, o.ring);
  });
const extra: unknown[] = [];
const extraIds = new Set<string>();
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
for (const p of plateau) {
  if (!p.id.startsWith(`${area.code}-`) || matchedIds.has(p.id)) continue;
  const outer = p.rings[0];
  if (!outer || outer.length < 4) continue;
  let sx = 0, sy = 0;
  const n = outer.length - 1;
  for (let k = 0; k < n; k++) {
    sx += outer[k][0];
    sy += outer[k][1];
  }
  if (inOsm(sx / n, sy / n)) continue;
  extraIds.add(p.id);
  extra.push({
    type: "Feature",
    properties: { id: p.id, h: Math.round(p.h * 10) / 10 },
    geometry: { type: "Polygon", coordinates: p.rings.map((r) => r.map(([lo, la]) => [r6(lo), r6(la)])) },
  });
}
writeFileSync(
  join(outDir, `${areaKey}-extra.geojson`),
  JSON.stringify({
    type: "FeatureCollection",
    source: "3D都市モデル（Project PLATEAU）東京都23区（CityGML 2020年度）の建物のうち、OpenStreetMap にないもの（国土交通省）",
    license: "CC BY 4.0",
    features: extra,
  }) + "\n",
);
console.log(`${area.name}の PLATEAU の建物のうち、地図にないもの ${extraIds.size} 棟（うち高さ15m以上 ${new Set((extra as { properties: { id: string; h: number } }[]).filter((f) => f.properties.h >= 15).map((f) => f.properties.id)).size} 棟）`);
writeFileSync(
  join(outDir, `${areaKey}.json`),
  JSON.stringify({
    area: area.name,
    bbox: area.bbox,
    source: "3D都市モデル（Project PLATEAU）東京都23区（CityGML 2020年度）bldg:measuredHeight（国土交通省）",
    license: "CC BY 4.0",
    created_at: new Date().toISOString().slice(0, 10),
    heights,
  }) + "\n",
);
console.log(`OSM 建物 ${osmCount} 棟のうち ${Object.keys(heights).length} 棟に実測の高さを割り当て`);
