/**
 * 会社をまとめる表（src/domain/companyMerge.json）を作る
 * - もと：data/company-merge/merged.json（1行が1社。同じ行に並んだ会社は、いちばん左の会社にまとめる）
 *   candidates.json を利用者が手でまとめ、残りを「明らかに同じもの」（自治体の部局・大学の学部・地名や店舗の違い・同じグループ・書き方違い）だけ足したもの（2026-11-30）
 * - 出力：{ まとめられる会社の鍵: 本体の会社名 }。鍵は companyName.ts の nameKey と同じ作り方
 * - REIT（投資法人）はスポンサーの会社に寄せない（REITの絞り込み・スポンサー表示のため）
 * 使い方：npx tsx scripts/company-merge-build.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { baseCanonical, nameKey } from "../src/domain/companyName";

const groups = JSON.parse(readFileSync("data/company-merge/merged.json", "utf8")) as string[][];
const map: Record<string, string> = {};
let n = 0;
for (const g of groups) {
  if (g.length < 2) continue;
  const rep = baseCanonical(g[0]);
  const repKey = nameKey(rep);
  for (const name of g.slice(1)) {
    const k = nameKey(baseCanonical(name));
    if (!k || k === repKey) continue;
    // REIT（投資法人）はスポンサーの会社に寄せない（REITの絞り込み・スポンサー表示から消えないように）
    if (/投資法人/.test(name) && !/投資法人/.test(rep)) continue;
    map[k] = rep;
    n++;
  }
}
const sorted = Object.fromEntries(Object.entries(map).sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync("src/domain/companyMerge.json", JSON.stringify(sorted, null, 0).replace(/","/g, '",\n"').replace(/^\{/, "{\n").replace(/\}$/, "\n}\n"), "utf8");
console.log({ groups: groups.filter((g) => g.length > 1).length, merged: n });
