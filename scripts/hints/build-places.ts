/**
 * 公開する dist に、建物ID → 名前・位置 の小さなファイル（dist/data/places/<番号>.json）を作る（2026-12-22）
 * 元は public/data/hd（会社の情報がある建物の詳細）。名前と位置は、もともと公開している索引（data/hints/ix）と同じ内容だけを入れる
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { PLACE_BUCKETS, placeBucket, type PlaceRow } from "../../src/data/buildingPlace";
import type { BuildingSplits } from "../../src/domain/buildingSplits";

const src = "public/data/hd";
const out = "dist/data/places";
const buckets: Record<string, PlaceRow>[] = Array.from({ length: PLACE_BUCKETS }, () => ({}));
// 地図の形から取った「建物の中の点」（scripts/hints/fill-places.ts）を先に使う。元の位置は住所や百科事典の座標で、隣の建物にずれていることがある
const extra = JSON.parse(readFileSync("data/curated/building-places.json", "utf8")) as Record<string, [number, number]>;
// 地図の形に付いている高さ・階数・種別（scripts/hints/fill-places.ts）。棟ごとに分けた建物は、元の輪郭の値ではなく棟の階数を使う
const tags = JSON.parse(readFileSync("data/curated/building-tags.json", "utf8")) as Record<string, [number | null, number | null, string | null]>;
for (const s of (JSON.parse(readFileSync("data/curated/building-splits.json", "utf8")) as BuildingSplits).parts) tags[s.cid] = [s.height ?? null, s.levels, null];
let n = 0;
let missing = 0;
for (const f of readdirSync(src)) {
  if (!f.endsWith(".json")) continue;
  const m = JSON.parse(readFileSync(`${src}/${f}`, "utf8")) as Record<string, { building_label?: string | null; lng?: number | null; lat?: number | null }>;
  for (const [cid, b] of Object.entries(m)) {
    const at = extra[cid] ?? (typeof b.lng === "number" && typeof b.lat === "number" ? [b.lng, b.lat] : undefined);
    if (!at) {
      missing++;
      continue;
    }
    buckets[placeBucket(cid)][cid] = [b.building_label || null, at[0], at[1], ...(tags[cid]?.some((v) => v !== null) ? tags[cid] : [])] as PlaceRow;
    n++;
  }
}
// 会社データにまだない建物（指摘で名前や会社が入った建物など）も、位置が分かっていればリンクで示せるようにする（2026-12-31）
for (const [cid, at] of Object.entries(extra)) {
  const b = buckets[placeBucket(cid)];
  if (b[cid]) continue;
  b[cid] = [null, at[0], at[1], ...(tags[cid]?.some((v) => v !== null) ? tags[cid] : [])] as PlaceRow;
  n++;
}
// 店などの名前だけが分かっている建物（会社の情報はまだない）も、位置の入っていない古いリンクで開けるようにする（2027-01-02）。名前は地図と同じ（public/data/names/r）
const nameOnly = JSON.parse(readFileSync("data/curated/name-only-places.json", "utf8")) as Record<string, [number, number]>;
for (const f of readdirSync("public/data/names/r")) {
  for (const [cid, v] of Object.entries(JSON.parse(readFileSync(`public/data/names/r/${f}`, "utf8")) as Record<string, [string, string][]>)) {
    const at = nameOnly[cid];
    const b = buckets[placeBucket(cid)];
    if (!at || b[cid]) continue;
    b[cid] = [v[0]?.[0] ?? null, at[0], at[1], ...(tags[cid]?.some((t) => t !== null) ? tags[cid] : [])] as PlaceRow;
    n++;
  }
}
if (n < 1000) throw new Error(`建物の位置が ${n} 件しかありません（${src} を確かめてください）`);
mkdirSync(out, { recursive: true });
let bytes = 0;
buckets.forEach((b, i) => {
  const s = JSON.stringify(b);
  bytes += s.length;
  writeFileSync(`${out}/${i}.json`, s);
});
console.log(`建物の名前と位置: ${n.toLocaleString()}棟を ${PLACE_BUCKETS}個に分けました（平均 ${Math.round(bytes / PLACE_BUCKETS / 1024)}KB）。位置が分からない建物 ${missing.toLocaleString()}棟`);
