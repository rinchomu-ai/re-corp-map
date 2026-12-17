/**
 * 座標の一覧から、その点を含む建物（全国の建物の形 ../re-corp-map-work/out/japan-buildings.pmtiles）をまとめて引く
 *   npx tsx scripts/focus/tiles-at.ts <入力.json：[[経度,緯度],...]> <出力.json：[{cid,name,levels}|null,...]>
 * Python など TypeScript 以外の照合から使う。点が建物の形の外なら null
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TileLocator } from "../lib/locate";

const [inp, outp] = process.argv.slice(2);
const ROOT = join(import.meta.dirname, "..", "..");
const pts: [number, number][] = JSON.parse(readFileSync(inp, "utf8"));
// NEAR_PX を付けると、点が建物の外（道路の上など）でも、その距離（z14 のタイル座標。1 ≒ 0.6m）までの一番近い建物を返す
const NEAR = Number(process.env.NEAR_PX ?? 0);
const tiles = await TileLocator.open(process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles"));
const out = [];
for (const [lng, lat] of pts) {
  const t = await tiles.at(lng, lat, NEAR);
  out.push((t?.exact || NEAR > 0) && t?.cid ? { cid: t.cid, name: t.name ?? null, levels: t.levels ?? null } : null);
}
await tiles.close();
writeFileSync(outp, JSON.stringify(out));
console.error(`点 ${pts.length} → 建物の形の中 ${out.filter(Boolean).length}`);
