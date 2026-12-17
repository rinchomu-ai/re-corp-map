/**
 * 会社名の書き方違いを、多いほうの書き方にそろえる表を作る。npx tsx scripts/name-variants.ts
 * 出力：src/domain/companyVariants.json（{ nameKey: 画面に出す名前 }）。canonicalCompany が使う。
 * 対象（どれも同じ会社として安全なものだけ）：
 *  1. 空白・中点・大文字小文字だけ違う書き方（長谷工コーポレ ーション → 長谷工コーポレーション）
 *  （「○○建設」と「○○建設工業」を自動でそろえるのは 2026-12-17 にやめた。別会社が混ざるため）
 * 別の会社の可能性があるもの（佐藤／佐藤工業、○○ホールディングス）は対象外。
 * 注意：名前の規則（baseCanonical など）を変えたら、このスクリプトを実行し直す
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// 表を空にして数える（表の影響を受けないように）
writeFileSync(join(import.meta.dirname, "../src/domain/companyVariants.json"), "{}\n");
const { baseCanonical, nameKey } = await import("../src/domain/companyName");

const ROOT = join(import.meta.dirname, "..");
const d = join(ROOT, "public/data/hints/ix");
const cnt = new Map<string, number>(); // 名前 → 建物数
for (const f of readdirSync(d)) {
  if (f === "dict.json") continue;
  const j = JSON.parse(readFileSync(join(d, f), "utf8")) as { buildings: Record<string, [string, string, number | null, number | null, [number, ...unknown[]][]]>; companies?: Record<string, [string, string]> };
  for (const b of Object.values(j.buildings)) {
    const seen = new Set<string>();
    for (const it of b[4]) {
      const n = j.companies?.[it[0]]?.[1];
      if (n) seen.add(baseCanonical(n));
    }
    for (const n of seen) cnt.set(n, (cnt.get(n) ?? 0) + 1);
  }
}
const table: Record<string, string> = {};
// 1. 空白・中点などだけ違う
const byKey = new Map<string, string[]>();
for (const n of cnt.keys()) {
  const k = nameKey(n);
  if (k.length >= 2) (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(n);
}
let spacing = 0;
for (const [k, v] of byKey) {
  if (v.length < 2) continue;
  const best = [...v].sort((a, b) => cnt.get(b)! - cnt.get(a)! || a.length - b.length)[0];
  table[k] = best;
  spacing++;
}
// 2.（2026-12-17 やめた）「○○建設」と「○○建設工業」を自動でそろえる決まりは、栗本建設（奈良・大阪に別法人）・第一建設／第一建設工業 のように
//   別の会社を混ぜていたため外した。同じ会社と確かめたものだけ data/company-merge/merged_company_consolidated_oneline_arrays.json に足す（docs/会社名の表記ゆれの洗い出し.md）
writeFileSync(join(ROOT, "src/domain/companyVariants.json"), JSON.stringify(table, null, 0) + "\n");
console.log({ spacing, total: Object.keys(table).length });
