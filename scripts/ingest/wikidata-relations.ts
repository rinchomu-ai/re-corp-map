/**
 * Wikidata から建物と企業の関係「候補」を取得する（初期エリア版）
 *   npx tsx scripts/ingest/wikidata-relations.ts
 *
 * - 対象: (a) OSM建物候補の wikidata タグ  (b) 初期エリア内に座標(P625)を持つ Wikidata 項目
 * - OSM対応: wikidata タグ一致（確度 medium）→ なければ座標を含むOSM建物（確度 low、要確認フラグ）
 * - 出力: data/ingest/wikidata/relationship-candidates.json（公開データには入らない）
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { INITIAL_AREA_BBOX } from "../../src/domain/area";
import { pointInGeometry, type BuildingCandidate } from "../lib/candidate";
import { aggregate, qid, relationQuery, sparql, summarize, type Row } from "../lib/wikidata";

const ROOT = join(import.meta.dirname, "..", "..");
const { candidates } = JSON.parse(readFileSync(join(ROOT, "data/ingest/osm/candidates.json"), "utf8")) as {
  candidates: BuildingCandidate[];
};
const qidToOsm = new Map<string, BuildingCandidate[]>();
for (const c of candidates) {
  const q = c.raw_tags.wikidata;
  if (q && /^Q\d+$/.test(q)) (qidToOsm.get(q) ?? qidToOsm.set(q, []).get(q)!).push(c);
}

const [w, s, e, n] = INITIAL_AREA_BBOX;
const boxQuery = `
SELECT DISTINCT ?item WHERE {
  SERVICE wikibase:box {
    ?item wdt:P625 ?coord .
    bd:serviceParam wikibase:cornerWest "Point(${w} ${s})"^^geo:wktLiteral .
    bd:serviceParam wikibase:cornerEast "Point(${e} ${n})"^^geo:wktLiteral .
  }
}`;

async function main() {
  const boxItems = (await sparql(boxQuery)).map((r) => qid(r.item?.value));
  const items = [...new Set([...qidToOsm.keys(), ...boxItems])];
  console.error(`対象項目: ${items.length}（OSMタグ ${qidToOsm.size} / 範囲内座標 ${boxItems.length}）`);
  const rows: Row[] = [];
  for (let i = 0; i < items.length; i += 150) rows.push(...(await sparql(relationQuery(items.slice(i, i + 150)))));

  const out = await aggregate(rows, async (item, pt) => {
    let osm = qidToOsm.get(item) ?? [];
    if (osm.length) return { ids: osm.map((c) => c.candidate_id), names: osm.map((c) => c.name), match: "osm_wikidata_tag" };
    if (pt) osm = candidates.filter((c) => pointInGeometry(pt, c.geometry));
    return osm.length
      ? { ids: osm.map((c) => c.candidate_id), names: osm.map((c) => c.name), match: "coordinate_in_footprint" }
      : { ids: [], names: [], match: "none" };
  });
  const dir = join(ROOT, "data/ingest/wikidata");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "relationship-candidates.json"),
    JSON.stringify({ fetched_at: new Date().toISOString(), license: "CC0 1.0 (Wikidata)", scope: "initial_area", candidates: out }, null, 2) + "\n",
  );
  console.log(summarize(out));
}

main();
