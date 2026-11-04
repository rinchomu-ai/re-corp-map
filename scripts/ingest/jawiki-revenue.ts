/**
 * 会社の売上高を日本語版ウィキペディアのインフォボックス（「売上高」欄）から読む。企業ボタンの並び順専用。
 *   npx tsx scripts/ingest/jawiki-revenue.ts
 *
 * - Wikidata の日本語版記事リンク（sitelink）→ MediaWiki API で記事の wikitext を取得（50件ずつ）
 * - 「売上高 = 1兆2,345億円」等を円に換算。連結・単体や年度は会社ごとに異なる概算値
 * - 数値は事実情報として並び順にのみ使い、画面には表示しない（記事本文は保存しない）
 * - 結果は Wikidata 由来（company-revenue.json）とマージし、より新しい／存在する方を採用
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { qid, sparql, UA } from "../lib/wikidata";
import { parseYen } from "../lib/yen";

const ROOT = join(import.meta.dirname, "..", "..");
const hints = JSON.parse(readFileSync(join(ROOT, "data/ingest/hints-full.json"), "utf8")) as {
  buildings: Record<string, { items: { company_wikidata: string }[] }>;
};
const qids = [...new Set(Object.values(hints.buildings).flatMap((b) => b.items.map((i) => i.company_wikidata)))];

async function main() {
  // 1) Wikidata → 日本語版記事タイトル
  const titleOf = new Map<string, string>();
  for (let i = 0; i < qids.length; i += 200) {
    const rows = await sparql(`
SELECT ?c ?title WHERE {
  VALUES ?c { ${qids.slice(i, i + 200).map((q) => `wd:${q}`).join(" ")} }
  ?a schema:about ?c ; schema:isPartOf <https://ja.wikipedia.org/> ; schema:name ?title .
}`);
    for (const r of rows) titleOf.set(qid(r.c?.value), r.title!.value);
  }
  // 2) 記事の wikitext から「売上高」欄
  const byTitle = new Map([...titleOf].map(([q, t]) => [t, q]));
  const titles = [...byTitle.keys()];
  const out: Record<string, { revenue_jpy: number; source: string }> = {};
  for (let i = 0; i < titles.length; i += 20) {
    const url = `https://ja.wikipedia.org/w/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2&redirects=1&titles=${encodeURIComponent(titles.slice(i, i + 20).join("|"))}`;
    let res: Response | null = null;
    for (let attempt = 1; attempt <= 5; attempt++) {
      res = await fetch(url, { headers: { "User-Agent": `${UA} (re-corp-map local prototype; low-volume infobox read)`, "Api-User-Agent": "re-corp-map/0.1" } });
      if (res.ok) break;
      const wait = Number(res.headers.get("retry-after")) || attempt * 20;
      console.error(`jawiki HTTP ${res.status}、${wait}秒待って再試行`);
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
    if (!res?.ok) throw new Error(`jawiki HTTP ${res?.status}`);
    const j = (await res.json()) as {
      query: { pages: { title: string; revisions?: { slots: { main: { content: string } } }[] }[]; redirects?: { from: string; to: string }[] };
    };
    const back = new Map((j.query.redirects ?? []).map((r) => [r.to, r.from]));
    for (const p of j.query.pages) {
      const text = p.revisions?.[0]?.slots.main.content ?? "";
      const line = /\|\s*売上高\s*=\s*([^\n]+)/.exec(text)?.[1];
      const yen = line ? parseYen(line) : null;
      const q = byTitle.get(p.title) ?? byTitle.get(back.get(p.title) ?? "");
      if (q && yen && yen > 0) out[q] = { revenue_jpy: yen, source: `jawiki:${p.title}` };
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  // 3) Wikidata 由来とマージ（ウィキペディアの値を優先：日本企業は円建てで新しいことが多い）
  const wdPath = join(ROOT, "data/ingest/wikidata/company-revenue.json");
  const wd = existsSync(wdPath) ? (JSON.parse(readFileSync(wdPath, "utf8")).companies as Record<string, { revenue_jpy: number }>) : {};
  const merged: Record<string, { revenue_jpy: number; source: string }> = {};
  for (const [q, v] of Object.entries(wd)) merged[q] = { revenue_jpy: v.revenue_jpy, source: "wikidata:P2139" };
  Object.assign(merged, out);
  writeFileSync(
    join(ROOT, "data/ingest/company-size.json"),
    JSON.stringify({ fetched_at: new Date().toISOString(), note: "売上高の概算（年度・連結/単体は会社ごとに異なる）。企業ボタンの並び順専用で、画面には表示しない", companies: merged }, null, 2) + "\n",
  );
  console.log({ companies: qids.length, ja_articles: titleOf.size, from_jawiki: Object.keys(out).length, total_with_revenue: Object.keys(merged).length });
}

if (process.argv[1]?.endsWith("jawiki-revenue.ts")) main();
