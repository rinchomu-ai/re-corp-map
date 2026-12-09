/**
 * 企業名の候補に出る「怪しい名前」を種類別に数える（配信済み public/data/hints/r の全地域）
 * 使い方：npx tsx scripts/stats/company-name-audit.ts [--examples=8]
 */
import { readdirSync, readFileSync } from "node:fs";
import { buildKnown, classifyCompanyName, KIND_LABEL, setKnownForAudit, setSolidForAudit } from "../../src/domain/companyClean";

const dir = "public/data/hints/r";
const ex = Number(process.argv.find((a) => a.startsWith("--examples="))?.split("=")[1] ?? 8);
const cnt = new Map<string, number>();
for (const f of readdirSync(dir)) {
  const j = JSON.parse(readFileSync(`${dir}/${f}`, "utf8")) as { buildings: Record<string, { items: { company: string }[] }> };
  for (const b of Object.values(j.buildings)) for (const i of b.items) cnt.set(i.company, (cnt.get(i.company) ?? 0) + 1);
}
setKnownForAudit(buildKnown([...cnt].filter(([, c]) => c >= 2).map(([n]) => n)));
const solid = new Set([...cnt].filter(([, c]) => c >= 5).map(([n]) => n.normalize("NFKC").replace(/株式会社|有限会社|s/g, "")));
setSolidForAudit(solid);
const by = new Map<string, [string, number][]>();
for (const [n, c] of cnt) {
  const k = classifyCompanyName(n).kind;
  (by.get(k) ?? by.set(k, []).get(k)!).push([n, c]);
}
console.log({ distinct: cnt.size, total_items: [...cnt.values()].reduce((a, b) => a + b, 0) });
for (const [k, l] of [...by].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`\n■ ${KIND_LABEL[k as keyof typeof KIND_LABEL] ?? k}（${k}）異なる名前 ${l.length} / 件数 ${l.reduce((a, [, c]) => a + c, 0)}`);
  if (k === "ok") continue;
  for (const [n, c] of l.sort((a, b) => b[1] - a[1]).slice(0, ex)) console.log(`   ${c}\t${n}`);
}

// 掃除後の異なる名前の数（publish.ts と同じ処理を当てた場合）
const after = new Set<string>();
const gone = new Map<string, [string, string[]][]>();
for (const [n, c] of cnt) {
  const r = classifyCompanyName(n);
  if (r.kind === "junk" || r.kind === "address") continue;
  if (r.kind === "ok" || !r.names.length) after.add(n.normalize("NFKC").replace(/株式会社|有限会社|\s/g, ""));
  else for (const x of r.names) after.add(x.normalize("NFKC").replace(/株式会社|有限会社|\s/g, ""));
  void c;
  if (r.kind !== "ok" && r.names.length) (gone.get(r.kind) ?? gone.set(r.kind, []).get(r.kind)!).push([n, r.names]);
}
console.log(`\n前 ${cnt.size} → 後 ${after.size}（異なる企業名）`);
for (const [k, l] of gone) console.log(k, l.slice(0, 4).map(([a, b]) => `${a}→${b.join("／")}`).join(" | "));
