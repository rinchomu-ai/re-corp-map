/**
 * Wikidata から全国の建物と企業の関係「候補」を取得し、全国建物タイル（PMTiles）の建物に対応付ける
 *   npx tsx scripts/ingest/wikidata-japan.ts <japan-buildings.pmtiles>
 *
 * 1. 性質ごとに「日本（P17=Q17）の項目で、その性質を持つもの」を列挙
 * 2. 150件ずつ関係を取得（建物・構造物に限定、個人は除外）
 * 3. 項目の座標を含む z14 タイルを読み、wikidata タグ一致 → 座標を含む建物 の順で対応付け
 *
 * Wikidata 問い合わせは逐次実行（公開エンドポイントへの負荷配慮）。結果はすべてレビュー待ちの候補。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile, type VectorTileLayer } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { aggregate, PROPERTY_ROLE, qid, relationQuery, sparql, summarize, type Row } from "../lib/wikidata";

const ROOT = join(import.meta.dirname, "..", "..");
const file = process.argv[2];
if (!file) throw new Error("usage: wikidata-japan.ts <pmtiles>");

// ---- 全国タイルの読み込み ----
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
const Z = 14;
const tileCache = new Map<string, VectorTileLayer | null>();
async function layerAt(x: number, y: number) {
  const k = `${x}/${y}`;
  if (!tileCache.has(k)) {
    const r = await pm.getZxy(Z, x, y);
    tileCache.set(k, r ? (new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building ?? null) : null);
  }
  return tileCache.get(k)!;
}
function inRings(px: number, py: number, rings: { x: number; y: number }[][]) {
  let inside = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i];
      const b = ring[j];
      if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
  return inside;
}

async function matchOsm(item: string, pt: [number, number] | null) {
  if (!pt) return { ids: [], names: [], match: "none" as const };
  const n = 2 ** Z;
  const fx = ((pt[0] + 180) / 360) * n;
  const r = (pt[1] * Math.PI) / 180;
  const fy = ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n;
  const tx = Math.floor(fx);
  const ty = Math.floor(fy);
  // タグ一致は周辺タイルも探す（項目の座標が建物の端にある場合）
  const tagged: { cid: string; name: string | null }[] = [];
  for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const L = await layerAt(tx + dx, ty + dy);
    if (!L) continue;
    for (let i = 0; i < L.length; i++) {
      const p = L.feature(i).properties as Record<string, unknown>;
      if (p.wikidata === item && !tagged.some((t) => t.cid === p.cid)) tagged.push({ cid: String(p.cid), name: (p.name as string) ?? null });
    }
  }
  if (tagged.length) return { ids: tagged.map((t) => `osm:${t.cid}`), names: tagged.map((t) => t.name), match: "osm_wikidata_tag" as const };
  const L = await layerAt(tx, ty);
  if (L) {
    const px = (fx - tx) * L.extent;
    const py = (fy - ty) * L.extent;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      if (inRings(px, py, f.loadGeometry())) {
        const p = f.properties as Record<string, unknown>;
        return { ids: [`osm:${p.cid}`], names: [(p.name as string) ?? null], match: "coordinate_in_footprint" as const };
      }
    }
  }
  return { ids: [], names: [], match: "none" as const };
}

async function main() {
  const t0 = Date.now();
  const items = new Set<string>();
  for (const pid of Object.keys(PROPERTY_ROLE)) {
    const rows = await sparql(`SELECT DISTINCT ?item WHERE { ?item p:${pid} [] ; wdt:P17 wd:Q17 . }`);
    rows.forEach((r) => items.add(qid(r.item?.value)));
    console.error(`${pid} ${PROPERTY_ROLE[pid].label}: ${rows.length}項目（累計 ${items.size}）`);
  }
  const list = [...items];
  const rows: Row[] = [];
  for (let i = 0; i < list.length; i += 150) {
    rows.push(...(await sparql(relationQuery(list.slice(i, i + 150)))));
    if ((i / 150) % 10 === 0) console.error(`関係取得 ${Math.min(i + 150, list.length)}/${list.length}`);
  }
  const out = await aggregate(rows, matchOsm);
  const dir = join(ROOT, "data/ingest/wikidata");
  mkdirSync(dir, { recursive: true });
  const summary = { ...summarize(out), wikidata_items_scanned: list.length, seconds: Math.round((Date.now() - t0) / 1000) };
  writeFileSync(
    join(dir, "japan-relationship-candidates.json"),
    JSON.stringify({ fetched_at: new Date().toISOString(), license: "CC0 1.0 (Wikidata)", scope: "japan", summary, candidates: out }) + "\n",
  );
  console.log(JSON.stringify(summary, null, 2));
  await fh.close();
}

main();
