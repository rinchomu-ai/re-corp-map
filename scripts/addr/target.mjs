/**
 * 住所を求める対象（会社の情報がある建物で、まだ計算していないもの）を書き出す
 *   node scripts/addr/target.mjs <前回の対象.json> <出力.json> → addr-from-abr.ts を都道府県ごとに → merge → build.ts
 * hints/index.json の1件は [名前, 会社, 経度, 緯度, …]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const J = (f) => JSON.parse(readFileSync(f, "utf8"));
const [prev, out] = process.argv.slice(2);
const b = J("public/data/hints/index.json").buildings, p = J("data/curated/building-places.json"), old = existsSync(prev) ? J(prev) : {}, o = {};
for (const c of Object.keys(b)) {
  if (old[c] || !/^(way|relation)\//.test(c)) continue;
  const q = p[c] ?? (b[c][3] != null ? [b[c][2], b[c][3]] : null);
  if (!q) continue;
  const [x, y] = Array.isArray(q) ? q : [q.lng, q.lat];
  if (x > 122 && x < 154 && y > 20 && y < 46) o[c] = [x, y];
}
writeFileSync(out, JSON.stringify(o));
console.log("対象", Object.keys(o).length);
