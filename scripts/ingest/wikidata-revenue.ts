/**
 * 参考情報に出てくる会社の売上高（Wikidata P2139）を取得する。企業ボタンの並び順（大きい会社から）に使う。
 *   npx tsx scripts/ingest/wikidata-revenue.ts
 *
 * - 各社の最新年度（P585 時点）の値を採用。会社ごとに年度・通貨が異なる
 * - 円以外は下記の概算レートで円換算する（並び順のためだけの概算。画面に金額は出さない）
 * - Wikidata に売上高がない会社は null（並び順では建物数順で後ろに回す）
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { qid, sparql, type Row } from "../lib/wikidata";

const ROOT = join(import.meta.dirname, "..", "..");
/** 概算の円換算レート（2026年の目安。並び順専用） */
const JPY_PER: Record<string, number> = { Q8146: 1, Q4917: 150, Q4916: 165, Q25224: 195, Q39099: 21, Q1104069: 110, Q202040: 0.11, Q4730: 20 };

const hints = JSON.parse(readFileSync(join(ROOT, "data/ingest/hints-full.json"), "utf8")) as {
  buildings: Record<string, { items: { company_wikidata: string }[] }>;
};
const qids = [...new Set(Object.values(hints.buildings).flatMap((b) => b.items.map((i) => i.company_wikidata)))];

async function main() {
  const rows: Row[] = [];
  for (let i = 0; i < qids.length; i += 200) {
    rows.push(
      ...(await sparql(`
SELECT ?c ?amount ?unit ?time WHERE {
  VALUES ?c { ${qids.slice(i, i + 200).map((q) => `wd:${q}`).join(" ")} }
  ?c p:P2139 ?st .
  ?st psv:P2139 ?v .
  ?v wikibase:quantityAmount ?amount ; wikibase:quantityUnit ?unit .
  OPTIONAL { ?st pq:P585 ?time . }
}`)),
    );
  }
  const best = new Map<string, { revenue_jpy: number; as_of: string | null; unit: string; approx: boolean }>();
  const skipped = new Set<string>();
  for (const r of rows) {
    const c = qid(r.c?.value);
    const unit = qid(r.unit?.value);
    const rate = JPY_PER[unit];
    if (!rate) {
      skipped.add(unit);
      continue;
    }
    const v = { revenue_jpy: Number(r.amount?.value) * rate, as_of: r.time?.value?.slice(0, 10) ?? null, unit, approx: unit !== "Q8146" };
    const cur = best.get(c);
    // 新しい年度を優先。年度不明同士なら大きい方
    if (!cur || (v.as_of ?? "") > (cur.as_of ?? "") || ((v.as_of ?? "") === (cur.as_of ?? "") && v.revenue_jpy > cur.revenue_jpy)) best.set(c, v);
  }
  writeFileSync(
    join(ROOT, "data/ingest/wikidata/company-revenue.json"),
    JSON.stringify({ fetched_at: new Date().toISOString(), source: "Wikidata P2139 (CC0)", note: "円以外は概算レートで換算。並び順専用", companies: Object.fromEntries(best) }, null, 2) + "\n",
  );
  console.log({ companies: qids.length, with_revenue: best.size, skipped_units: [...skipped] });
  const top = [...best.entries()].sort((a, b) => b[1].revenue_jpy - a[1].revenue_jpy).slice(0, 5);
  console.log(top.map(([q, v]) => `${q} ${(v.revenue_jpy / 1e12).toFixed(2)}兆円 (${v.as_of ?? "年度不明"})`).join("\n"));
}

main();
