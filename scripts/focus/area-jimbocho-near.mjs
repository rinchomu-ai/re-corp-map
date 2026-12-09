/**
 * 住所（番まで）を国土地理院の住所検索で座標にし、近くの「関係が薄い建物」を出す（マンション名→地図の建物の照合用）
 *   node scripts/focus/area-jimbocho-near.mjs "東京都千代田区西神田二丁目4" [半径m=60]
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
const [q, rm = "60"] = process.argv.slice(2);
const j = JSON.parse(readFileSync(join(import.meta.dirname, process.env.JB_FILE ?? "../../data/focus/area-jimbocho-all.json"), "utf8"));
const res = await (await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`)).json();
if (!res.length) { console.log("住所が見つからない"); } else {
const [x, y] = res[0].geometry.coordinates;
console.log(res[0].properties.title, x, y);
const d = (r) => Math.hypot((r.lng - x) * Math.cos((y * Math.PI) / 180), r.lat - y) * 111000;
for (const r of j.gaps.map((r) => ({ ...r, m: d(r) })).filter((r) => r.m <= +rm).sort((a, b) => (b.area ?? 0) - (a.area ?? 0)))
  console.log(`${Math.round(r.m)}m ${r.area ?? "-"}m² ${r.levels ?? "-"}F ${r.name ?? "(名前なし)"} ${r.cid} 有:${r.have.join("/") || "なし"}`);
}
