/**
 * 国土地理院の市区町村コード表（地理院地図の muni.js）から、コード → 「都道府県＋市区町村」の対応表を作る
 *   node scripts/ingest/gsi-muni.mjs
 * 出力: public/data/muni.json（タップした地点の住所表示で、逆ジオコーダの muniCd を名前に直すのに使う）
 * 出典: 国土地理院（地理院地図 https://maps.gsi.go.jp/js/muni.js）
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
const js = await (await fetch("https://maps.gsi.go.jp/js/muni.js", { headers: { "User-Agent": "re-corp-map/0.1" } })).text();
const out = {};
for (const m of js.matchAll(/MUNI_ARRAY\["(\d+)"\]\s*=\s*'([^']+)'/g)) {
  const [, pref, , city] = m[2].split(",");
  out[m[1].replace(/^0/, "")] = pref + city.replace(/[\s　]/g, "");
}
writeFileSync(join(import.meta.dirname, "../../public/data/muni.json"), JSON.stringify(out));
console.log(Object.keys(out).length);
