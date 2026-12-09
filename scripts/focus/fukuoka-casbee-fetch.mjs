/** 福岡市 CASBEE福岡 届出一覧（令和4〜7年度のHTML表）→ ../re-corp-map-work/casbee/fukuoka.json（建築物名称・所在地・建築主・設計者）。同一ホスト2秒以上。 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
const B = "https://www.city.fukuoka.lg.jp/jutaku-toshi/shinsa/life/kentikubutu-kankyouhairyo/";
const pages = ["2013-5-20_2_2_3_2_2.html", "2013-5-20_2_2_3_2_2_2.html", "2024.html", "2025.html"];
const out = [];
for (const p of pages) {
  await new Promise((s) => setTimeout(s, 2100));
  const h = await (await fetch(B + p, { headers: { "user-agent": "re-corp-map research" } })).text();
  for (const tr of h.match(/<tr[\s\S]*?<\/tr>/g) ?? []) {
    const cells = [...tr.matchAll(/<td[\s\S]*?<\/td>/g)].map((m) => m[0].replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim());
    if (cells.length < 8 || !/^20\d\d-\d+/.test(cells[0])) continue;
    // 受付番号, 名称, 評価, (PDF×3), 所在地, 建築主, 設計者, 工事種別, 用途 ...
    const rest = cells.filter((c) => !/^・?\s*（?PDF|^[SABC][+-]?$/.test(c) && c);
    out.push({ src: B + p, name: rest[1], place: rest[2], owner: rest[3], designer: rest[4], kind: rest[5], floors: "" });
  }
}
writeFileSync(join(import.meta.dirname, "..", "..", "..", "re-corp-map-work", "casbee", "fukuoka.json"), JSON.stringify(out, null, 1));
console.log(out.length, out.slice(0, 3));
