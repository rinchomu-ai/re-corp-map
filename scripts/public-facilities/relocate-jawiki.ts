/**
 * ウィキペディア施設記事のうち、位置の照合で落ちたもの（座標が建物の外／座標の位置に建物がない）を照合し直す
 *   npx tsx scripts/public-facilities/relocate-jawiki.ts
 * data/public-facilities/jawiki-facilities.json を上書き更新する（記事は読み直さない）
 * 1. 座標のすぐ近くの建物：建物名が施設名と近い、または学校（敷地が広く、近くの棟が校舎である見込みが高い）なら採用
 * 2. そうでなければ OSM 施設名索引（osm_index.py の osm-names.sqlite）で同じ名前の施設を座標から600m以内で探し、その位置の建物に付ける
 * 採用したものは注記を「位置を見直して対応付け（理由）」に置き換える。結果はすべて未確認。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { nameSimilarity, TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "../..");
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const F = join(ROOT, "data/public-facilities/jawiki-facilities.json");
const db = new DatabaseSync(join(process.env.TEMP ?? "/tmp", "public-facilities", "osm-names.sqlite"), { readOnly: true });
const byKey = db.prepare("select lon, lat, name from names where key = ?");

// geocode.py の key() と同じ正規化（括弧・空白・記号・自治体名と「立」の接頭辞を除く）
const PREFIX = /^(東京都|北海道|秋田県|長崎県|長崎市|品川区|世田谷区)?(立)?|^(都|道|府|県|市|区|町|村)立/;
function key(s: string): string {
  let k = s.normalize("NFKC").replace(/[（(【\[].*?[）)】\]]/g, "").replace(/[\s・･\-‐ー－―〜~「」『』]/g, "");
  k = k.replace(PREFIX, "").replace(PREFIX, "");
  return k.length >= 4 ? k : "";
}
const dist = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * 91000, (a[1] - b[1]) * 111000);
const SCHOOL = /(小学校|中学校|高等学校|高校|義務教育学校|中等教育学校|特別支援学校|大学|高等専門学校)/;

type B = { title: string; lng: number | null; lat: number | null; osm_cid: string | null; osm_name?: string | null; review_flags: string[] };
const d = JSON.parse(readFileSync(F, "utf8")) as { buildings: B[] };
const tiles = await TileLocator.open(TILES);
const st = { target: 0, near_name: 0, near_school: 0, osm_name: 0, still: 0 };
let n = 0;
for (const b of d.buildings) {
  const outside = b.review_flags.some((f) => f.includes("建物の外"));
  const none = b.review_flags.some((f) => f.includes("建物がない"));
  if ((!outside && !none) || b.lng == null || b.lat == null) continue;
  st.target++;
  if (++n % 2000 === 0) console.error(n, st);
  const title = b.title.replace(/\s*\(.*\)$/, "");
  let hit: { cid: string; name: string | null; why: string } | null = null;
  // 1. すぐ近くの建物
  const near = await tiles.at(b.lng, b.lat);
  if (near) {
    if (near.name && nameSimilarity(title, near.name) >= 0.5) hit = { cid: near.cid, name: near.name, why: "近くの建物の名前が一致" };
    else if (SCHOOL.test(title) && (!near.name || nameSimilarity(title, near.name) >= 0.3)) hit = { cid: near.cid, name: near.name, why: "学校の敷地内の近くの建物" };
  }
  // 2. 同じ名前の OSM 施設を600m以内で
  if (!hit) {
    const k = key(title);
    if (k) {
      const cands = (byKey.all(k) as { lon: number; lat: number; name: string }[])
        .map((r) => ({ ...r, d: dist([r.lon, r.lat], [b.lng!, b.lat!]) }))
        .filter((r) => r.d <= 600)
        .sort((x, y) => x.d - y.d);
      for (const c of cands.slice(0, 3)) {
        const t = await tiles.at(c.lon, c.lat);
        if (t && (t.exact || (t.name && nameSimilarity(title, t.name) >= 0.5))) {
          hit = { cid: t.cid, name: t.name, why: `同じ名前の OSM 施設（記事の座標から約${Math.round(c.d)}m）` };
          break;
        }
      }
    }
  }
  if (!hit) {
    st.still++;
    continue;
  }
  if (hit.why.startsWith("近くの建物")) st.near_name++;
  else if (hit.why.startsWith("学校")) st.near_school++;
  else st.osm_name++;
  b.osm_cid = hit.cid;
  b.osm_name = hit.name;
  b.review_flags = [...b.review_flags.filter((f) => !/建物の外|建物がない/.test(f)), `位置を見直して対応付け（${hit.why}）`];
}
await tiles.close();
writeFileSync(F, JSON.stringify(d, null, 1));
console.log(st);
