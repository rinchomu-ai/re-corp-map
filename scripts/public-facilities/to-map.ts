/**
 * 公共施設の候補（candidates.json、geocode.py の後）を地図の建物に結び付け、publish.ts が読む形で書き出す
 *   npx tsx scripts/public-facilities/to-map.ts
 * 出力: data/public-facilities/map-buildings.json（jawiki-buildings.ts と同じ JwBuilding 形式）
 * - 座標を含む建物（全国建物タイル）を探す。見つからない・建物名が施設名と大きく違うものは review_flags に書き、publish.ts 側で除外される
 * - 関係は2つ：設置者（role=other、ラベル「設置者」。所有者とは別。所有者は記録しない）と、最新の指定管理者（role=operator、ラベル「指定管理者」）
 * - すべて未確認。出典は自治体の公表資料（ページ番号付き）
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nameSimilarity, TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "../..");
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
type Rel = { organization_name: string; designation_period: { from: string | null; to: string | null }; source: { url: string; locator: string | null; title: string }; note: string };
type Fac = { facility_id: string; facility_name: string; latitude: number | null; longitude: number | null; establisher: { name: string }; relationships: Rel[]; location_source?: { method: string } };

const cand = JSON.parse(readFileSync(join(ROOT, "data/public-facilities/candidates.json"), "utf8")) as { facilities: Fac[] };
if (!existsSync(TILES)) throw new Error("全国建物タイルが見つからない: " + TILES);
const tiles = await TileLocator.open(TILES);
const out: unknown[] = [];
const st = { facilities: 0, located: 0, building: 0, name_mismatch: 0, no_building: 0 };
const slug = (s: string) => "pf:" + s.normalize("NFKC").replace(/\s/g, "");
for (const f of cand.facilities) {
  st.facilities++;
  if (f.latitude == null || f.longitude == null || !f.relationships.length) continue;
  st.located++;
  const b = await tiles.at(f.longitude, f.latitude);
  const op = f.relationships[f.relationships.length - 1];
  const flags = [`公共施設の公表資料から自動取得（未確認）：${op.source.title}${op.source.locator ? ` ${op.source.locator}` : ""}`];
  if (op.designation_period.from || op.designation_period.to) flags.push(`指定期間 ${op.designation_period.from ?? "?"}〜${op.designation_period.to ?? "?"}`);
  if (op.note) flags.push(op.note);
  if (f.location_source?.method) flags.push(`位置：${f.location_source.method}`);
  if (!b) {
    flags.push("建物を特定できず");
    st.no_building++;
  } else if (b.name && nameSimilarity(b.name, f.facility_name) < 0.3) {
    flags.push(`地図の建物名「${b.name}」と施設名が一致しない`);
    st.name_mismatch++;
  } else st.building++;
  out.push({
    title: f.facility_name,
    url: op.source.url,
    wikidata_item: null,
    lng: f.longitude,
    lat: f.latitude,
    osm_cid: b?.cid ?? null,
    relations: [
      { role: "other", label: "設置者", company: f.establisher.name, company_id: slug(f.establisher.name), jv: null },
      { role: "operator", label: "指定管理者", company: op.organization_name, company_id: slug(op.organization_name), jv: null },
    ],
    review_flags: flags,
    source: "official_site",
  });
}
await tiles.close();
writeFileSync(join(ROOT, "data/public-facilities/map-buildings.json"), JSON.stringify({ generated_at: new Date().toISOString(), buildings: out }, null, 1));
console.log(st);
