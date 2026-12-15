/**
 * 子会社 → 親会社（大手）の対応表を作る。npx tsx scripts/parent-companies.ts
 * 親会社が地図で色を決めている大手（src/domain/companyColors.ts の MAJOR_COMPANIES）なら、その子会社も親会社の色で塗るため。
 * - 自動：会社の Wikidata ID を使い、大手の Wikidata から「親組織（P749）」をたどって子会社を集める（地図に出る会社だけ残す）
 * - 手書き：data/curated/parent-companies.manual.json（{"子会社名": "親会社名"}）。自動より優先
 * 出力：public/data/parent-companies.json（{"子会社名": "大手の名前"}）
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MAJOR_COMPANIES, majorOf } from "../src/domain/companyColors";

const ROOT = join(import.meta.dirname, "..");
const dict = JSON.parse(readFileSync(join(ROOT, "public/data/hints/ix/dict.json"), "utf8")) as { companies: [string, string][] };
// dict.companies が空（地域ファイルに分割済み）のとき用に、地域ファイルからも集める
const names = new Map<string, string>(); // QID → 名前
for (const [id, n] of dict.companies) if (/^Q\d+$/.test(id)) names.set(id, n);
if (!names.size) {
  const { readdirSync } = await import("node:fs");
  const d = join(ROOT, "public/data/hints/ix");
  for (const f of readdirSync(d)) {
    if (f === "dict.json") continue;
    const j = JSON.parse(readFileSync(join(d, f), "utf8")) as { companies?: Record<string, [string, string]> };
    for (const [id, n] of Object.values(j.companies ?? {})) if (/^Q\d+$/.test(id)) names.set(id, n);
  }
}
// 大手の Wikidata ID（地図に出ている会社のうち、名前が大手に当たるもの。名前がちょうど大手の名前のものを優先）
const parentOf = new Map<string, string>(); // QID → 大手の名前
for (const [id, n] of names) {
  const m = majorOf(n);
  if (m && m.key !== "gov" && m.key !== "zaidan" && n.replace(/^株式会社|株式会社$/g, "") === m.name) parentOf.set(id, m.name);
}
console.log("大手の Wikidata ID:", parentOf.size, [...parentOf.values()].join(","));

const result: Record<string, string> = {};
const ids = [...parentOf.keys()];
for (let i = 0; i < ids.length; i += 8) {
  const vals = ids.slice(i, i + 8).map((x) => `wd:${x}`).join(" ");
  const q = `SELECT ?c ?p WHERE { VALUES ?p { ${vals} } ?c wdt:P749+ ?p . }`;
  const r = await fetch("https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(q), { headers: { "User-Agent": "re-corp-map-data/1.0", Accept: "application/sparql-results+json" } });
  if (!r.ok) {
    console.log("失敗", r.status);
    continue;
  }
  const j = (await r.json()) as { results: { bindings: { c: { value: string }; p: { value: string } }[] } };
  for (const b of j.results.bindings) {
    const c = b.c.value.split("/").pop()!;
    const p = b.p.value.split("/").pop()!;
    const cn = names.get(c);
    if (cn && !majorOf(cn)) result[cn] = parentOf.get(p)!; // 自分で色がある会社は対象外
  }
  await new Promise((r) => setTimeout(r, 1000));
}
// ウィキペディア日本語版の「親会社」欄から集めたもの（scripts/parent-companies-jawiki.ts）。Wikidata より優先、手書きより後
const jawikiPath = join(ROOT, "data/curated/parent-companies.jawiki.json");
if (existsSync(jawikiPath)) {
  const jw = JSON.parse(readFileSync(jawikiPath, "utf8")) as Record<string, string>;
  for (const [c, p] of Object.entries(jw)) if (!majorOf(c) && MAJOR_COMPANIES.some((m) => m.name === p)) result[c] = p;
  console.log("jawiki:", Object.keys(jw).length);
}
const manualPath =join(ROOT, "data/curated/parent-companies.manual.json");
const manual = existsSync(manualPath) ? (JSON.parse(readFileSync(manualPath, "utf8")) as Record<string, string>) : {};
for (const [c, p] of Object.entries(manual)) {
  if (!MAJOR_COMPANIES.some((m) => m.name === p)) console.log("手書きの親が大手にない:", c, "→", p);
  else result[c] = p;
}
writeFileSync(join(ROOT, "public/data/parent-companies.json"), JSON.stringify(result));
console.log("子会社:", Object.keys(result).length, "（手書き", Object.keys(manual).length, "）");
console.log(Object.entries(result).slice(0, 15));
