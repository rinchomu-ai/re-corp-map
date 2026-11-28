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
import { createHash } from "node:crypto";
import { nameSimilarity, normName, TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "../..");
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
type Rel = { organization_name: string; designation_period: { from: string | null; to: string | null }; source: { url: string; locator: string | null; title: string }; note: string };
type Fac = { facility_id: string; facility_name: string; facility_aliases?: string[]; pref?: string | null; muni?: string | null; latitude: number | null; longitude: number | null; establisher: { name: string }; relationships: Rel[]; location_source?: { method: string } };

const cand = JSON.parse(readFileSync(join(ROOT, "data/public-facilities/candidates.json"), "utf8")) as { facilities: Fac[] };
if (!existsSync(TILES)) throw new Error("全国建物タイルが見つからない: " + TILES);
const tiles = await TileLocator.open(TILES);
const out: unknown[] = [];
const st = { facilities: 0, located: 0, building: 0, name_mismatch: 0, no_building: 0 };
const slug = (s: string) => "pf:" + s.normalize("NFKC").replace(/\s/g, "");
// 住所のない施設（2026-11-29 追加）：施設名を全国の建物名の索引で引き、同じ市町村（なければ都道府県）の近くに同名の建物が1棟だけなら、その建物にする
const NAME_INDEX = process.env.NAME_INDEX_FILE ?? join(ROOT, "../re-corp-map-work/out/osm-name-index.json");
const nameIndex: Record<string, { cid: string; lng: number; lat: number }[]> = existsSync(NAME_INDEX) ? JSON.parse(readFileSync(NAME_INDEX, "utf8")) : {};
// OSM の施設の点（名前付きの POI。../re-corp-map-work/out/osm-pois.jsonl：[経度, 緯度, 名前, タグ]）も引く
const POIS = join(ROOT, "../re-corp-map-work/out/osm-pois.jsonl");
if (existsSync(POIS)) {
  let i = 0;
  for (const line of readFileSync(POIS, "utf8").split(/\r?\n/)) {
    if (!line) continue;
    try {
      const [lng, lat, name] = JSON.parse(line);
      const k = normName(String(name));
      if (k.length >= 4) (nameIndex[k] ??= []).push({ cid: `poi:${i++}`, lng, lat });
    } catch { /* */ }
  }
}
const CACHE = join(process.env.TEMP ?? "/tmp", "condo-navi-cache");
const centers = new Map<string, [number, number] | null>();
async function centerOf(q: string): Promise<[number, number] | null> {
  if (centers.has(q)) return centers.get(q)!;
  const u = `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`;
  const enc = encodeURIComponent(u);
  const file = join(CACHE, enc.length <= 180 ? enc : "h_" + createHash("sha1").update(u).digest("hex"));
  let t = "";
  if (existsSync(file)) t = readFileSync(file, "utf8");
  else {
    await new Promise((r) => setTimeout(r, 1000));
    try { t = await (await fetch(u, { headers: { "User-Agent": "re-corp-map-research/0.1" }, signal: AbortSignal.timeout(15000) })).text(); writeFileSync(file, t); } catch { /* 取れなければ使わない */ }
  }
  let c: [number, number] | null = null;
  try { c = JSON.parse(t || "[]")[0]?.geometry?.coordinates ?? null; } catch { /* */ }
  centers.set(q, c);
  return c;
}
const km = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) * 111;
let byIndex = 0;
for (const f of cand.facilities) {
  if (f.latitude != null || !f.pref || !f.relationships.length) continue;
  const keys = [...new Set([f.facility_name, ...(f.facility_aliases ?? [])].map((x) => normName(x)).filter((x) => x.length >= 4))];
  const hits = [...new Map(keys.flatMap((k) => nameIndex[k] ?? []).map((h) => [h.cid, h])).values()];
  if (!hits.length) continue;
  const c = await centerOf(f.pref + (f.muni ?? ""));
  if (!c) continue;
  const near = hits.filter((h) => km([h.lng, h.lat], c) <= (f.muni ? 15 : 60));
  // 建物名と施設の点が同じ場所（150m以内）を指すものは1か所と数える
  if (!near.length || near.some((h) => km([h.lng, h.lat], [near[0].lng, near[0].lat]) > 0.15)) continue;
  f.longitude = near[0].lng;
  f.latitude = near[0].lat;
  f.location_source = { method: `施設名で地図の建物名の索引から（${f.pref}${f.muni ?? ""}の近くに同名の建物・施設が1か所だけ）` };
  byIndex++;
}
console.error("施設名で位置を決めた施設", byIndex);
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
