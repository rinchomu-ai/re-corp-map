/**
 * 日本語版ウィキペディアの基礎情報「親会社」「主要株主」欄から、大手（地図で色を決めている会社）の子会社を集める。npx tsx scripts/parent-companies-jawiki.ts
 * 大手の名前で「親会社」を含むページを検索 → ページの親会社欄のリンクが大手に当たるものだけ残す → 地図に出る会社名に当たるものだけ残す
 * 出力：data/curated/parent-companies.jawiki.json（{"子会社名": "大手の名前"}）。scripts/parent-companies.ts が読む（手書き > jawiki > Wikidata）
 * 出典：ウィキペディア日本語版（CC BY-SA）。推定・未確認
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MAJOR_COMPANIES, majorOf } from "../src/domain/companyColors";
import { baseCanonical } from "../src/domain/companyName";

const ROOT = join(import.meta.dirname, "..");
const API = "https://ja.wikipedia.org/w/api.php";
const H = { "User-Agent": "re-corp-map-data/1.0" };
const get = async (p: Record<string, string>) => {
  for (let k = 0; k < 6; k++) {
    const r = await fetch(API + "?format=json&maxlag=5&" + new URLSearchParams(p), { headers: H });
    const t = await r.text();
    if (t.startsWith("{")) return JSON.parse(t) as any;
    await new Promise((res) => setTimeout(res, 5000 * (k + 1)));
  }
  return {} as any;
};

// 地図に出る会社名（正規化した形 → 画面の名前）
const mapNames = new Map<string, string>();
const d = join(ROOT, "public/data/hints/ix");
for (const f of readdirSync(d)) {
  if (f === "dict.json") continue;
  const j = JSON.parse(readFileSync(join(d, f), "utf8")) as { companies?: Record<string, [string, string]> };
  for (const [, n] of Object.values(j.companies ?? {})) mapNames.set(baseCanonical(n), n);
}
console.log("地図の会社名:", mapNames.size);

const majors = MAJOR_COMPANIES.filter((m) => m.key !== "gov" && m.key !== "zaidan");
const out: Record<string, string> = {};
const seen = new Set<string>();
for (const m of majors) {
  const titles: string[] = [];
  for (let off = 0; off < 500; off += 50) {
    const j = await get({ action: "query", list: "search", srlimit: "50", sroffset: String(off), srsearch: `insource:"親会社" ${m.name}` });
    const s = j.query?.search ?? [];
    titles.push(...s.map((x: { title: string }) => x.title));
    if (s.length < 50) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  for (let i = 0; i < titles.length; i += 40) {
    const chunk = titles.slice(i, i + 40).filter((t) => !seen.has(m.key + t));
    if (!chunk.length) continue;
    const j = await get({ action: "query", prop: "revisions", rvprop: "content", rvslots: "main", titles: chunk.join("|") });
    for (const pg of Object.values(j.query?.pages ?? {}) as any[]) {
      const text: string = pg.revisions?.[0]?.slots?.main?.["*"] ?? "";
      // 親会社欄はそのまま。主要株主欄は、その会社の持ち株が過半数（50%以上）と書いてあるものだけ（「主要株主」は少数株主も並ぶため）
      const links: string[] = [];
      const LINK = /\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g;
      for (const x of text.matchAll(/\|\s*(親会社|主要株主)\s*=([^\n]*(?:\n(?!\s*\|)[^\n]*)*)/g)) {
        if (x[1] === "親会社") links.push(...[...x[2].matchAll(LINK)].map((y) => y[1]));
        else
          for (const line of x[2].split("\n")) {
            const pc = /(\d{2,3}(?:\.\d+)?)\s*[%％]/.exec(line);
            if (pc && +pc[1] >= 50) links.push(...[...line.matchAll(LINK)].map((y) => y[1]));
          }
      }
      if (!links.some((l) => majorOf(l)?.key === m.key)) continue;
      const child = baseCanonical(String(pg.title).replace(/\s*\((?:企業|会社|株式会社)[^)]*\)$/, ""));
      if (majorOf(child)) continue;
      const shown = mapNames.get(child);
      if (shown) out[shown] = m.name;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  console.log(m.name, "→ 累計", Object.keys(out).length);
}
writeFileSync(join(ROOT, "data/curated/parent-companies.jawiki.json"), JSON.stringify(out, null, 1) + "\n");
console.log(Object.entries(out).map(([c, p]) => `${c}→${p}`).join(" / "));
