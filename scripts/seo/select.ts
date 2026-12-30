/**
 * 検索用ページに載せる建物を選び、市区町村と町名を国土地理院の住所検索で調べて data/curated/seo-pages.json に覚える
 *   npx tsx scripts/seo/select.ts [今回調べる最大件数=600]
 * 途中で止めても続きから。建物の情報を大きく足したら動かす（公開のときは build-seo.ts が、覚えてある建物だけでページを作る）
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { MAX_PAGES, pick } from "./pick";

const OUT = "data/curated/seo-pages.json";
const db = (existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { note: "検索用ページに載せる建物の市区町村コードと町名（国土地理院の住所検索）", pages: {} }) as { note: string; pages: Record<string, [string, string]> };
const picked = pick();
const want = picked.slice(0, MAX_PAGES).filter((p) => !db.pages[p.cid]).slice(0, Number(process.argv[2] ?? 600));
let ok = 0, bad = 0;
const save = () => writeFileSync(OUT, JSON.stringify(db).replace(/\],"/g, '],\n"') + "\n");
const queue = [...want];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      try {
        const r = await fetch(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${p.at[1]}&lon=${p.at[0]}`, { signal: AbortSignal.timeout(15000) });
        const j = (await r.json()) as { results?: { muniCd: string; lv01Nm: string } };
        if (j.results) (db.pages[p.cid] = [j.results.muniCd, j.results.lv01Nm.replace("－", "")]), ok++;
        else bad++;
      } catch { bad++; }
      if ((ok + bad) % 100 === 0) save();
    }
  }),
);
save();
console.log({ 条件に合う建物: picked.length, 今回: ok, 住所なし: bad, 合計: Object.keys(db.pages).length, 残り: Math.max(0, Math.min(MAX_PAGES, picked.length) - Object.keys(db.pages).length) });
