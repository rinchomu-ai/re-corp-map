/**
 * 名前のない建物に、中にある施設（OSM の点）の名前を割り当てる
 *   npx tsx scripts/ingest/poi-names.ts [施設の点.jsonl]
 *
 * - 施設の点は scripts/ingest/osm-pois.py の出力（既定：../re-corp-map-work/out/osm-pois.jsonl）
 * - 建物の形は全国タイル（japan-buildings.pmtiles）の z14 から読む。施設の点がある区画だけ読む
 * - 対象：地図でタップできる建物（isTappableCandidate）のうち、名前が付いていないもの
 * 出力: data/ingest/osm/poi-names.json  { cid: { lng, lat, pois: [[名前, 種類], ...] } }
 * ライセンス: ODbL 1.0（© OpenStreetMap contributors）
 */
import { createReadStream, mkdirSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { isTappableCandidate } from "../../src/domain/candidateRules";
import { rankPois, type Poi } from "../../src/domain/poiNames";

const ROOT = join(import.meta.dirname, "..", "..");
const POIS = process.argv[2] ?? join(ROOT, "../re-corp-map-work/out/osm-pois.jsonl");
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const Z = 14;
const n = 2 ** Z;
const lonX = (lon: number) => ((lon + 180) / 360) * n;
const latY = (lat: number) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n;

// 1. 施設の点を z14 の区画ごとにまとめる
const byTile = new Map<string, { x: number; y: number; name: string; kind: string }[]>();
let total = 0;
let skipped = 0;
for await (const line of createInterface({ input: createReadStream(POIS, "utf8") })) {
  if (!line) continue;
  let row: [number, number, string, string];
  try {
    row = JSON.parse(line);
  } catch {
    skipped++; // 名前に特殊な改行文字が含まれ、行が途中で切れた場合など
    continue;
  }
  const [lon, lat, name, kind] = row;
  const fx = lonX(lon), fy = latY(lat);
  const key = `${Math.floor(fx)}/${Math.floor(fy)}`;
  let a = byTile.get(key);
  if (!a) byTile.set(key, (a = []));
  a.push({ x: fx, y: fy, name, kind });
  total++;
}
console.error({ pois: total, skipped, tiles: byTile.size });

// 2. 区画ごとに建物の形を読み、点が入っている建物を探す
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
type P = { x: number; y: number };
const inRing = (px: number, py: number, r: P[]) => {
  let c = false;
  for (let i = 0, k = r.length - 1; i < r.length; k = i++) if (r[i].y > py !== r[k].y > py && px < ((r[k].x - r[i].x) * (py - r[i].y)) / (r[k].y - r[i].y) + r[i].x) c = !c;
  return c;
};
const out: Record<string, { lng: number; lat: number; pois: Poi[] }> = {};
let done = 0;
for (const [key, pts] of byTile) {
  const [tx, ty] = key.split("/").map(Number);
  const r = await pm.getZxy(Z, tx, ty);
  if (++done % 5000 === 0) console.error(`${done}/${byTile.size} 区画`);
  if (!r) continue;
  const L = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;
  if (!L) continue;
  for (let i = 0; i < L.length; i++) {
    const f = L.feature(i);
    const p = f.properties as Record<string, unknown>;
    if (p.name) continue; // もう名前がある建物は対象外
    const t = { building: (p.building as string) ?? null, name: null, height: (p.height as number) ?? null, levels: (p.levels as number) ?? null };
    if (!isTappableCandidate(t)) continue;
    const rings = f.loadGeometry() as P[][];
    // 外接矩形で先にふるい落とす
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const ring of rings) for (const q of ring) (minX = Math.min(minX, q.x)), (minY = Math.min(minY, q.y)), (maxX = Math.max(maxX, q.x)), (maxY = Math.max(maxY, q.y));
    const hits: Poi[] = [];
    for (const pt of pts) {
      const px = (pt.x - tx) * L.extent, py = (pt.y - ty) * L.extent;
      if (px < minX || px > maxX || py < minY || py > maxY) continue;
      // 偶奇規則（中庭などの穴も正しく扱う）
      let inside = false;
      for (const ring of rings) if (inRing(px, py, ring)) inside = !inside;
      if (inside) hits.push([pt.name, pt.kind]);
    }
    if (!hits.length) continue;
    const cid = String(p.cid);
    const cur = out[cid];
    const ring0 = rings[0];
    const cxT = ring0.reduce((s, q) => s + q.x, 0) / ring0.length / L.extent + tx;
    const cyT = ring0.reduce((s, q) => s + q.y, 0) / ring0.length / L.extent + ty;
    const lng = (cxT / n) * 360 - 180;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * cyT) / n))) * 180) / Math.PI;
    out[cid] = { lng: cur?.lng ?? +lng.toFixed(6), lat: cur?.lat ?? +lat.toFixed(6), pois: rankPois([...(cur?.pois ?? []), ...hits]).slice(0, 8) };
  }
}
await fh.close();

mkdirSync(join(ROOT, "data/ingest/osm"), { recursive: true });
writeFileSync(join(ROOT, "data/ingest/osm/poi-names.json"), JSON.stringify({ generated_at: new Date().toISOString(), source: "OpenStreetMap（© OpenStreetMap contributors, ODbL）", buildings: out }) + "\n");
console.log({ buildings_named: Object.keys(out).length });
