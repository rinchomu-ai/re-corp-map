/**
 * 国土数値情報の公立施設の点（ksj.py の出力）を地図の建物に結び付け、publish.ts が読む形で書き出す
 *   npx tsx scripts/public-facilities/ksj-to-map.ts
 * 出力: data/public-facilities/ksj-buildings.json（結び付けられたものだけ）
 * - 位置は住所からの推定（建物単位ではない）なので条件を分ける：
 *   学校＝点を含む建物（敷地が大きく誤りにくい）。建物名があって大きく違うものは除く
 *   役場・公的集会施設＝地図の建物名と施設名が近いものだけ
 * - 関係は「設置者」（role=other）1つ。所有者は記録しない。CC BY 4.0（出典：国土数値情報〈国土交通省〉を加工して作成）
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nameSimilarity, TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "../..");
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const WORK = join(process.env.TEMP ?? "/tmp", "public-facilities");
type P = { name: string; lon: number; lat: number; address: string | null; establisher: string; level: string; kind: string; source: string };
const d = JSON.parse(readFileSync(join(WORK, "ksj-points.json"), "utf8")) as { sources: Record<string, { page: string; title: string; credit: string }>; points: P[] };
const tiles = await TileLocator.open(TILES);
const out: unknown[] = [];
const st = { points: d.points.length, school: 0, hall: 0, no_building: 0, rejected: 0 };
let i = 0;
for (const p of d.points) {
  if (++i % 10000 === 0) console.error(i, st);
  const b = await tiles.at(p.lon, p.lat);
  if (!b) {
    st.no_building++;
    continue;
  }
  const sim = b.name ? nameSimilarity(p.name, b.name) : 0;
  const ok = p.kind === "学校" ? b.exact && !(b.name && sim < 0.3) : !!b.name && sim >= 0.5;
  if (!ok) {
    st.rejected++;
    continue;
  }
  if (p.kind === "学校") st.school++;
  else st.hall++;
  const src = d.sources[p.source];
  out.push({
    title: p.name,
    url: src.page,
    wikidata_item: null,
    lng: p.lon,
    lat: p.lat,
    osm_cid: b.cid,
    relations: [{ role: "other", label: "設置者", company: p.establisher, company_id: `jw:${p.establisher}`, jv: null }],
    review_flags: [`${src.title}から自動取得（未確認）。${src.credit}`, ...(b.name ? [] : ["地図の建物に名前がなく、位置だけで対応付け"])],
    source: "official_site",
  });
}
await tiles.close();
writeFileSync(join(ROOT, "data/public-facilities/ksj-buildings.json"), JSON.stringify({ generated_at: new Date().toISOString(), license: "CC BY 4.0（国土数値情報）", buildings: out }));
console.log(st);
