/**
 * REIT の公式物件一覧（reit-official.json）のうち、名前で地図の建物と照合できなかった物件を、所在地の位置で地図に載せる
 * （2026-12-03 ユーザー指示「REITのページから建物を足して。1000増やしたい」）
 *   npx tsx scripts/ingest/reit-locate.ts
 *
 * - 所在地が番地まである物件を国土地理院の住所検索で位置にし（1秒に1件。結果は geocode-cache.json に保存）、
 *   その位置を含む建物があればその建物に「所有（REIT）」を付ける（建物名は物件名と違ってよい。未確認）
 * - 位置を含む建物がなければ20m以内のいちばん近い建物、それもなければその位置にピンで出す（cid は "pt:経度,緯度"）
 * - 同じ REIT の別の物件がもう載っている建物には重ねない
 * 出力: data/ingest/portfolio/reit-located.json（reit-official.json と同じ候補の形。publish.ts が読む）
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Geocoder, TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "..", "..");
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
type Cand = { company_qid: string; company: string; kind: string; property_name: string; address?: string | null; source_url: string; osm_cid: string | null; osm_name?: string | null; lng: number | null; lat: number | null; review_flags: string[]; ownership?: unknown };

const src = JSON.parse(readFileSync(join(ROOT, "data/ingest/portfolio/reit-official.json"), "utf8")) as { candidates: Cand[] };
const geo = new Geocoder(join(ROOT, "data/ingest/geocode-cache.json"));
const tiles = await TileLocator.open(TILES);
const taken = new Set(src.candidates.filter((c) => c.osm_cid).map((c) => `${c.osm_cid}|${c.company}`));
const out: Cand[] = [];
const st = { 未照合: 0, 番地あり: 0, 位置が分かった: 0, 建物に付けた: 0, ピン: 0, 重なり: 0 };
let n = 0;
for (const c of src.candidates) {
  if (c.osm_cid) continue;
  st.未照合++;
  const addr = (c.address ?? "").normalize("NFKC");
  if (!/[0-9]|丁目|番地/.test(addr.replace(/^.*?[都道府県]/, ""))) continue;
  st.番地あり++;
  const ll = await geo.locate(addr);
  if (++n % 50 === 0) geo.save();
  if (!ll) continue;
  st.位置が分かった++;
  // 位置を含む建物、なければ20m以内（全国タイルの区画で40単位≒20m）のいちばん近い建物。どちらもなければピン
  const b = await tiles.at(ll[0], ll[1], 40);
  const cid = b ? b.cid : `pt:${ll[0].toFixed(5)},${ll[1].toFixed(5)}`;
  if (taken.has(`${cid}|${c.company}`)) {
    st.重なり++;
    continue;
  }
  taken.add(`${cid}|${c.company}`);
  const flag = b
    ? `公式サイトの物件一覧の所在地（${c.address}）を住所検索した位置${b.exact ? "" : "の20m以内"}の建物${b.name && b.name !== c.property_name ? `（地図の建物名は「${b.name}」）` : ""}・未確認`
    : `公式サイトの物件一覧の所在地（${c.address}）を住所検索した位置（地図の建物は特定できず）・未確認`;
  out.push({ ...c, osm_cid: cid, osm_name: b ? b.name : null, lng: ll[0], lat: ll[1], review_flags: [...c.review_flags.filter((f) => !/照合できず/.test(f)), flag] });
  if (b) st.建物に付けた++;
  else st.ピン++;
}
geo.save();
await tiles.close();
writeFileSync(
  join(ROOT, "data/ingest/portfolio/reit-located.json"),
  JSON.stringify({ updated_at: new Date().toISOString(), note: "REITの公式物件一覧のうち、所在地の住所検索の位置で地図に載せたもの（scripts/ingest/reit-locate.ts）。すべて未確認", candidates: out }, null, 1) + "\n",
);
console.log(st);
