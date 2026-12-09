/** 札幌市 建築物環境配慮制度の公表（平成30〜令和7年度のHTML表）→ ../re-corp-map-work/casbee/sapporo.json（建築物名称・所在地・用途・建築主・設計者）。同一ホスト2秒以上。 */
import { writeFileSync, existsSync, readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
const W = join(import.meta.dirname, "..", "..", "..", "re-corp-map-work", "casbee");
mkdirSync(join(W, "raw"), { recursive: true });
const pages = [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025].map((y) => [y, y === 2024 ? "https://www.city.sapporo.jp/s076/195429.html" : `https://www.city.sapporo.jp/kankyo/casbee/kouhyou/casbee_${y}.html`]);
const out = [];
for (const [y, u] of pages) {
  const f = join(W, "raw", `sp_${y}.html`);
  let h = existsSync(f) ? readFileSync(f, "utf8") : "";
  if (h.length < 5000) { await new Promise((s) => setTimeout(s, 2100)); h = await (await fetch(u, { headers: { "user-agent": "re-corp-map research" } })).text(); writeFileSync(f, h); }
  let col = null;
  for (const tr of h.match(/<tr[\s\S]*?<\/tr>/g) ?? []) {
    const cells = [...tr.matchAll(/<t[dh][\s\S]*?<\/t[dh]>/g)].map((m) => m[0].replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim());
    const hi = cells.findIndex((c) => /^建築物名称/.test(c));
    if (hi >= 0 && cells.some((c) => /^所在地/.test(c))) { col = { name: hi, place: cells.findIndex((c) => /^所在地/.test(c)), use: cells.findIndex((c) => /用途/.test(c)), owner: cells.findIndex((c) => /^建築主/.test(c)), designer: cells.findIndex((c) => /^設計者/.test(c)) }; continue; }
    if (!col || cells.length < 5 || !cells[col.place]) continue;
    out.push({ src: u, year: y, name: cells[col.name], place: cells[col.place], use: cells[col.use] ?? "", owner: cells[col.owner] ?? "", designer: cells[col.designer] ?? "", floors: "" });
  }
}
writeFileSync(join(W, "sapporo.json"), JSON.stringify(out, null, 1));
const withOwner = out.filter((r) => r.owner && r.owner !== "-");
console.log(out.length, "建築主あり", withOwner.length, out.slice(0, 2));
