/**
 * PLATEAU（国交省の3D都市モデル）の実測の高さを、地図の OSM 建物（cid）に割り当てる
 *   npx tsx scripts/tiles/plateau-heights.ts <japan-buildings.pmtiles> [--area=tokyo23|shinagawa|osaka]
 *
 * - 東京23区以外の都市（--area=osaka など）は、G空間情報センターの CityGML を
 *   scripts/tiles/plateau-citygml.ts で建物ごとの1行（ndjson）にしたものを読む（2026-12-03 大阪市から）
 * - 高さの出典: 3D都市モデル（Project PLATEAU）東京都23区（CityGML 2020年度）の bldg:measuredHeight（航空測量による実測）
 *   を Indigo 社がベクトルタイルにしたもの（https://github.com/indigo-lab/plateau-tokyo23ku-building-mvt-2020）。ライセンス CC BY 4.0
 * - 割り当て方: OSM 建物の代表点（外周の重心）を含む PLATEAU の建物の高さ。含む建物がなければ割り当てない（推測しない）
 * - 取得したタイルは data/ingest/plateau/tiles/ に保存し、2回目以降は再取得しない
 * - 23区全体（--area=tokyo23、既定）: 2026-12-03 ユーザー指示「オフィスビルやホテルなのに高さ9mはおかしい。スクリプトで高さを取って減らしたい」。
 *   23区を囲む範囲を 0.04 度の格子に分け、マスごとにファイルを作る（地図は映ったマスだけ読む）。マスの一覧は public/data/plateau/index.json
 * 出力: public/data/plateau/<マス>.json  { heights: { cid: 高さ(m) } }
 *       public/data/plateau/<マス>-extra.geojson  PLATEAU の建物のうち、地図（OSM）にないもの
 *         （どの OSM の建物とも対応せず、代表点が OSM の建物の内側にもないもの。OSM で数棟が1つに描かれている所に重ねないため）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join, resolve } from "node:path";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const ROOT = join(import.meta.dirname, "..", "..");
const UA = process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1";
const PLATEAU_URL = "https://indigo-lab.github.io/plateau-tokyo23ku-building-mvt-2020";
const SOURCE = "3D都市モデル（Project PLATEAU）東京都23区（CityGML 2020年度）bldg:measuredHeight（国土交通省）";

type Area = { name: string; code: string; bbox: [number, number, number, number]; city?: string };
/** CityGML から作る都市（ndjson は scripts/tiles/plateau-citygml.ts の出力） */
const CITIES: Record<string, { name: string; code: string; prefix: string; bbox: [number, number, number, number]; ndjson: string; source: string }> = {
  osaka: {
    name: "大阪市",
    code: "27100",
    prefix: "osk",
    bbox: [135.36, 34.56, 135.6, 34.76],
    ndjson: "../re-corp-map-work/plateau/osaka/bldg.ndjson",
    source: "3D都市モデル（Project PLATEAU）大阪市（CityGML 2022年度）bldg:measuredHeight（国土交通省）",
  },
};
/** 区ごとの範囲（以前の品川だけの版） */
const AREAS: Record<string, Area> = {
  shinagawa: { name: "品川区", code: "13109", bbox: [139.692, 35.582, 139.785, 35.641] },
};
/** 23区を囲む範囲と、マスの大きさ（度） */
const T23: [number, number, number, number] = [139.56, 35.5, 139.93, 35.82];
const STEP = 0.04;
function gridAreas(prefix = "t23", label = "東京23区", code = "131", box = T23, city?: string): [string, Area][] {
  const out: [string, Area][] = [];
  for (let i = 0; box[0] + i * STEP < box[2]; i++)
    for (let j = 0; box[1] + j * STEP < box[3]; j++) {
      const w = +(box[0] + i * STEP).toFixed(3), s = +(box[1] + j * STEP).toFixed(3);
      out.push([`${prefix}-${i}-${j}`, { name: `${label}（マス${i}-${j}）`, code, city, bbox: [w, s, +(w + STEP).toFixed(3), +(s + STEP).toFixed(3)] }]);
    }
  return out;
}

/** CityGML から作った建物（1行1棟 {id, h, rings}）を都市ごとに1回だけ読む */
const cityBldgs = new Map<string, PBldg[]>();
function loadCity(key: string): PBldg[] {
  const hit = cityBldgs.get(key);
  if (hit) return hit;
  const list: PBldg[] = [];
  for (const line of readFileSync(resolve(ROOT, CITIES[key].ndjson), "utf8").split("\n")) {
    if (!line.trim()) continue;
    const o = JSON.parse(line) as { id: string; h: number; rings: Ring[] };
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const [lo, la] of o.rings[0] ?? []) {
      a = Math.min(a, lo); b = Math.min(b, la); c = Math.max(c, lo); d = Math.max(d, la);
    }
    list.push({ id: o.id, h: o.h, rings: o.rings, box: [a, b, c, d] });
  }
  cityBldgs.set(key, list);
  return list;
}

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
const CELL = 0.001;
function inRing(lo: number, la: number, r: Ring) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if (yi > la !== yj > la && lo < ((xj - xi) * (la - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const PZ = 16;
const OZ = 14;
const cacheDir = join(ROOT, "data/ingest/plateau/tiles");
const outDir = join(ROOT, "public/data/plateau");
mkdirSync(cacheDir, { recursive: true });
mkdirSync(outDir, { recursive: true });
let fetched = 0;

async function runArea(file: string, areaKey: string, area: Area): Promise<{ heights: number; extra: number } | null> {
  const [minLon, minLat, maxLon, maxLat] = area.bbox;
  // ---- 1. PLATEAU の建物（z16）。マスの外の建物も、マスの中の OSM 建物にかかるので、少し広めに読む ----
  const plateau: PBldg[] = [];
  const pad = 0.002;
  if (area.city)
    for (const p of loadCity(area.city))
      if (!(p.box[2] < minLon - pad || p.box[0] > maxLon + pad || p.box[3] < minLat - pad || p.box[1] > maxLat + pad)) plateau.push(p);
  if (!area.city) for (let x = tileX(minLon - pad, PZ); x <= tileX(maxLon + pad, PZ); x++)
    for (let y = tileY(maxLat + pad, PZ); y <= tileY(minLat - pad, PZ); y++) {
      const cache = join(cacheDir, `${PZ}-${x}-${y}.pbf`);
      let buf: Buffer;
      if (existsSync(cache)) buf = readFileSync(cache);
      else {
        // 回線が切れたら3回まで取り直す。それでもだめなら保存しない（次の実行で取り直す）
        let got: { ok: boolean; status: number; buf: Buffer } | null = null;
        for (let t = 0; t < 3 && !got; t++) {
          try {
            const res = await fetch(`${PLATEAU_URL}/${PZ}/${x}/${y}.pbf`, { headers: { "User-Agent": UA } });
            got = { ok: res.ok, status: res.status, buf: res.ok ? Buffer.from(await res.arrayBuffer()) : Buffer.alloc(0) };
          } catch {
            await new Promise((r) => setTimeout(r, 2000 * (t + 1)));
          }
        }
        if (!got) continue;
        buf = got.buf;
        if (got.ok || got.status === 404) writeFileSync(cache, buf);
        fetched++;
        await new Promise((r) => setTimeout(r, 150));
      }
      if (!buf.length) continue;
      const L = new VectorTile(new Pbf(buf)).layers.bldg;
      if (!L) continue;
      for (let i = 0; i < L.length; i++) {
        const f = L.feature(i);
        const h = f.properties.measuredHeight;
        // 元のタイルには 1e+298 のような壊れた値が少しある（23区で500棟ほど）。東京スカイツリー（634m）より高いものは使わない（2026-12-03）
        if (typeof h !== "number" || !(h > 0) || h >= 700) continue;
        const rings = f.loadGeometry().map((r) => r.map((p) => [toLon(x + p.x / L.extent, PZ), toLat(y + p.y / L.extent, PZ)] as [number, number]));
        let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
        for (const [lo, la] of rings[0] ?? []) {
          a = Math.min(a, lo); b = Math.min(b, la); c = Math.max(c, lo); d = Math.max(d, la);
        }
        plateau.push({ id: String(f.properties["建物ID"] ?? ""), h, rings, box: [a, b, c, d] });
      }
    }
  if (!plateau.length) return null;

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
  const buildingAt = (lo: number, la: number): PBldg | null => {
    for (const i of grid.get(`${Math.floor(lo / CELL)},${Math.floor(la / CELL)}`) ?? []) {
      const p = plateau[i];
      if (lo < p.box[0] || lo > p.box[2] || la < p.box[1] || la > p.box[3]) continue;
      // 外周の内側で、穴（2つ目以降の輪）の外側
      if (inRing(lo, la, p.rings[0]) && !p.rings.slice(1).some((r) => inRing(lo, la, r))) return p;
    }
    return null;
  };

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
  const heights: Record<string, number> = {};
  const matchedIds = new Set<string>();
  const osmRings: { ring: Ring; box: [number, number, number, number] }[] = [];
  const osmGrid = new Map<string, number[]>();
  const seen = new Set<string>();
  for (let x = tileX(minLon - pad, OZ); x <= tileX(maxLon + pad, OZ); x++)
    for (let y = tileY(maxLat + pad, OZ); y <= tileY(minLat - pad, OZ); y++) {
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
          const rr = ring.map((p) => [toLon(x + p.x / L.extent, OZ), toLat(y + p.y / L.extent, OZ)] as [number, number]);
          let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
          for (const [lo, la] of rr) {
            a = Math.min(a, lo); b = Math.min(b, la); c = Math.max(c, lo); d = Math.max(d, la);
          }
          const k = osmRings.push({ ring: rr, box: [a, b, c, d] }) - 1;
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
        // 代表点がこのマスの中の建物だけ（隣のマスと二重にしない）
        if (lo < minLon || lo >= maxLon || la < minLat || la >= maxLat) continue;
        const pb = buildingAt(lo, la);
        if (pb) {
          heights[cid] = Math.round(pb.h * 10) / 10;
          matchedIds.add(pb.id);
        }
      }
    }
  await fh.close();

  // ---- 3. PLATEAU の建物のうち、地図（OSM）にないもの ----
  const inOsm = (lo: number, la: number) =>
    (osmGrid.get(`${Math.floor(lo / CELL)},${Math.floor(la / CELL)}`) ?? []).some((k) => {
      const o = osmRings[k];
      return lo >= o.box[0] && lo <= o.box[2] && la >= o.box[1] && la <= o.box[3] && inRing(lo, la, o.ring);
    });
  const extra: unknown[] = [];
  const extraIds = new Set<string>();
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
  for (const p of plateau) {
    if (!p.id.startsWith(area.code) || matchedIds.has(p.id)) continue;
    const outer = p.rings[0];
    if (!outer || outer.length < 4) continue;
    let sx = 0, sy = 0;
    const n = outer.length - 1;
    for (let k = 0; k < n; k++) {
      sx += outer[k][0];
      sy += outer[k][1];
    }
    const lo = sx / n, la = sy / n;
    if (lo < minLon || lo >= maxLon || la < minLat || la >= maxLat) continue;
    if (inOsm(lo, la)) continue;
    extraIds.add(p.id);
    extra.push({
      type: "Feature",
      properties: { id: p.id, h: Math.round(p.h * 10) / 10 },
      geometry: { type: "Polygon", coordinates: p.rings.map((r) => r.map(([a, b]) => [r6(a), r6(b)])) },
    });
  }
  if (!Object.keys(heights).length && !extraIds.size) return null;
  writeFileSync(
    join(outDir, `${areaKey}-extra.geojson`),
    JSON.stringify({ type: "FeatureCollection", source: `${area.city ? CITIES[area.city].source : SOURCE} の建物のうち、OpenStreetMap にないもの`, license: "CC BY 4.0", features: extra }) + "\n",
  );
  writeFileSync(join(outDir, `${areaKey}.json`), JSON.stringify({ area: area.name, bbox: area.bbox, source: area.city ? CITIES[area.city].source : SOURCE, license: "CC BY 4.0", created_at: new Date().toISOString().slice(0, 10), heights }) + "\n");
  return { heights: Object.keys(heights).length, extra: extraIds.size };
}

const file = process.argv[2];
const areaArg = process.argv.find((a) => a.startsWith("--area="))?.slice(7) ?? "tokyo23";
// 汎用の都市：--area=city --code=14100 --name=横浜市 --year=2024 --ndjson=<path>（scripts/tiles/plateau-cities.ts が呼ぶ）。範囲は建物から求める
const argOf = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
if (areaArg === "city") {
  const code = argOf("code")!, ndjson = argOf("ndjson")!;
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const line of readFileSync(ndjson, "utf8").split("\n")) {
    const m = /"rings":\[\[\[([\d.]+),([\d.]+)\]/.exec(line);
    if (!m) continue;
    const lo = Number(m[1]), la = Number(m[2]);
    a = Math.min(a, lo); b = Math.min(b, la); c = Math.max(c, lo); d = Math.max(d, la);
  }
  const snap = (v: number, up: boolean) => +((up ? Math.ceil : Math.floor)(v / STEP) * STEP).toFixed(3);
  CITIES.city = {
    name: argOf("name") ?? code,
    code,
    prefix: `c${code}`,
    bbox: [snap(a, false), snap(b, false), snap(c, true), snap(d, true)],
    ndjson,
    source: `3D都市モデル（Project PLATEAU）${argOf("name") ?? code}（CityGML ${argOf("year") ?? ""}年度）bldg:measuredHeight（国土交通省）`,
  };
}
const cityArg = CITIES[areaArg];
const runList: [string, Area][] =
  areaArg === "tokyo23" ? gridAreas()
  : cityArg ? gridAreas(cityArg.prefix, cityArg.name, cityArg.code, cityArg.bbox, areaArg)
  : AREAS[areaArg] ? [[areaArg, AREAS[areaArg]]] : [];
if (!file || !runList.length) {
  console.error("使い方: npx tsx scripts/tiles/plateau-heights.ts <japan-buildings.pmtiles> [--area=tokyo23|shinagawa|osaka]");
  process.exit(1);
}
const written: { key: string; bbox: [number, number, number, number] }[] = [];
let totalH = 0, totalE = 0;
for (const [areaKey, area] of runList) {
  const r = await runArea(file, areaKey, area);
  if (!r) continue;
  written.push({ key: areaKey, bbox: area.bbox });
  totalH += r.heights;
  totalE += r.extra;
  console.log(`${area.name}: 高さ ${r.heights} 棟・地図にない建物 ${r.extra} 棟（取得したタイル 累計${fetched}枚）`);
}
// マスの一覧：今回の範囲（東京23区・都市）のマスを入れ替え、ほかの範囲のマスは残す
if (areaArg === "tokyo23" || cityArg) {
  const prefix = cityArg ? cityArg.prefix : "t23";
  const idxFile = join(outDir, "index.json");
  const old = existsSync(idxFile) ? (JSON.parse(readFileSync(idxFile, "utf8")) as { areas?: { key: string; bbox: [number, number, number, number] }[] }) : {};
  const keep = (old.areas ?? []).filter((a) => !a.key.startsWith(`${prefix}-`));
  writeFileSync(
    idxFile,
    JSON.stringify({ source: "3D都市モデル（Project PLATEAU）bldg:measuredHeight（国土交通省）。都市ごとの年度は各マスのファイルの source", license: "CC BY 4.0", areas: [...keep, ...written] }) + "\n",
  );
}
console.log({ マス: written.length, 高さを割り当てた建物: totalH, 地図にない建物: totalE, 取得したタイル: fetched });
