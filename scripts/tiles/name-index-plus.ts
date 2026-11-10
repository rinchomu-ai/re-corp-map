/**
 * 建物名索引に、「中の施設名から推定した建物名」を足した版を作る
 *   npx tsx scripts/tiles/name-index-plus.ts [元の索引.json] [出力.json]
 *
 * - 足すのは、建物を代表できる施設（ホテル・病院・学校・役所など）が1つだけ入っている建物の名前だけ
 *   （poiLabel が asName としたもの）。会社の事務所（office=*）はテナントで持ち主とは限らないため足さない
 * - 店などが入っているだけの建物（「〜が入る建物」）は足さない
 * - 物件一覧・ウィキペディア・法人番号などとの照合スクリプトに NAME_INDEX_FILE / OSM_NAME_INDEX で渡して使う
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { normName } from "../lib/locate";
import { poiLabel, type Poi } from "../../src/domain/poiNames";

const ROOT = join(import.meta.dirname, "..", "..");
const [src = join(ROOT, "../re-corp-map-work/out/osm-name-index.json"), dst = join(ROOT, "../re-corp-map-work/out/osm-name-index-plus.json")] = process.argv.slice(2);

const idx: Record<string, { cid: string; lng: number; lat: number }[]> = JSON.parse(readFileSync(src, "utf8"));
const pn: Record<string, { lng: number; lat: number; pois: Poi[] }> = JSON.parse(readFileSync(join(ROOT, "data/ingest/osm/poi-names.json"), "utf8")).buildings;
let added = 0;
for (const [cid, b] of Object.entries(pn)) {
  const l = poiLabel(b.pois);
  if (!l?.asName) continue;
  const kind = b.pois.find(([n]) => n === l.label)?.[1] ?? "";
  if (kind.startsWith("office=")) continue; // テナントの会社名は建物名として使わない
  const k = normName(l.label);
  if (!k) continue;
  const list = (idx[k] ??= []);
  if (list.some((x) => x.cid === cid)) continue;
  list.push({ cid, lng: b.lng, lat: b.lat });
  added++;
}
writeFileSync(dst, JSON.stringify(idx));
console.log({ names: Object.keys(idx).length, added });
