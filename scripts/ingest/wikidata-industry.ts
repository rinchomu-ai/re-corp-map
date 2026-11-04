/**
 * 参考情報に出てくる会社が不動産業かを判定する（企業ボタンの並び順専用）
 *   npx tsx scripts/ingest/wikidata-industry.ts
 *
 * 判定：Wikidata の業種（P452）または種類（P31）のラベルに「不動産・real estate・REIT」等を含む、
 *       または社名に「不動産・地所・投資法人・リート」等を含む。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { qid, sparql } from "../lib/wikidata";

const ROOT = join(import.meta.dirname, "..", "..");
const hints = JSON.parse(readFileSync(join(ROOT, "data/ingest/hints-full.json"), "utf8")) as {
  buildings: Record<string, { items: { company_wikidata: string; company: string }[] }>;
};
const names = new Map<string, string>();
for (const b of Object.values(hints.buildings)) for (const i of b.items) names.set(i.company_wikidata, i.company);
const qids = [...names.keys()];

export const RE_INDUSTRY = /不動産|real estate|REIT|リート/i;
export const RE_NAME = /不動産|地所|投資法人|リート|REIT|リアルティ|都市開発|ビルディング|森ビル|ヒューリック/i;

async function main() {
  const re = new Map<string, string>();
  for (let i = 0; i < qids.length; i += 200) {
    const rows = await sparql(`
SELECT ?c ?lab WHERE {
  VALUES ?c { ${qids.slice(i, i + 200).map((q) => `wd:${q}`).join(" ")} }
  { ?c wdt:P452 ?x } UNION { ?c wdt:P31 ?x }
  ?x rdfs:label ?lab . FILTER(LANG(?lab) IN ("ja", "en"))
}`);
    for (const r of rows) {
      const lab = r.lab?.value ?? "";
      if (RE_INDUSTRY.test(lab)) re.set(qid(r.c?.value), `業種:${lab}`);
    }
  }
  for (const [q, n] of names) if (!re.has(q) && RE_NAME.test(n)) re.set(q, `社名:${n}`);
  writeFileSync(
    join(ROOT, "data/ingest/company-industry.json"),
    JSON.stringify({ fetched_at: new Date().toISOString(), note: "不動産業の判定（並び順専用）", real_estate: Object.fromEntries(re) }, null, 2) + "\n",
  );
  console.log({ companies: qids.length, real_estate: re.size });
  console.log([...re.keys()].slice(0, 30).map((q) => names.get(q)).join(" / "));
}

if (process.argv[1]?.endsWith("wikidata-industry.ts")) main();
