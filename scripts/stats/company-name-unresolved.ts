/** 掃除しても残った怪しい名前（反映できなかったもの）を JSON で出す。使い方：npx tsx scripts/stats/company-name-unresolved.ts */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { isSuspectName } from "../../src/domain/companyClean";
const dir = "public/data/hints/r";
const cnt = new Map<string, number>();
for (const f of readdirSync(dir)) {
  const j = JSON.parse(readFileSync(`${dir}/${f}`, "utf8")) as { buildings: Record<string, { items: { company: string }[] }> };
  for (const b of Object.values(j.buildings)) for (const i of b.items) cnt.set(i.company, (cnt.get(i.company) ?? 0) + 1);
}
const list = [...cnt].filter(([n]) => isSuspectName(n)).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }));
mkdirSync("data/reports", { recursive: true });
writeFileSync("data/reports/company-name-unresolved.json", JSON.stringify({ generated_at: new Date().toISOString(), distinct: list.length, names: list }, null, 1));
console.log({ distinct: list.length, top: list.slice(0, 8) });
