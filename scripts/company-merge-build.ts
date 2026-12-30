/**
 * 会社をまとめる表（src/domain/companyMerge.json）を作る
 * - もと：data/company-merge/merged.json（1行が1社。同じ行に並んだ会社は、いちばん左の会社にまとめる）
 *   candidates.json を利用者が手でまとめ、残りを「明らかに同じもの」（自治体の部局・大学の学部・地名や店舗の違い・同じグループ・書き方違い）だけ足したもの（2026-11-30）
 * - 出力：{ まとめられる会社の鍵: 本体の会社名 }。鍵は companyName.ts の nameKey と同じ作り方
 * - REIT（投資法人）はスポンサーの会社に寄せない（REITの絞り込み・スポンサー表示のため）
 * - 2026-12-03：利用者がさらに手でまとめ直した data/company-merge/merged_company_consolidated_oneline_arrays.json を正とする
 *   （アパグループ・Eneos・NTT各社・大学は「国立大学法人◯◯」など、行のいちばん左の名前を本体に）
 *   ただし自治体そのもの（富山県 など）は、その県の財団などにまとめない（県が持つ建物がすべて財団の名前になるため）
 * 使い方：npx tsx scripts/company-merge-build.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { baseCanonical, nameKey } from "../src/domain/companyName";

const groups = JSON.parse(readFileSync("data/company-merge/merged_company_consolidated_oneline_arrays.json", "utf8")) as string[][];
const map: Record<string, string> = {};
let n = 0;
// 本体にする名前の直し（正式名のほうを本体に。伊東豊雄建築設計事務所が正式名）
const REP_FIX: Record<string, string> = { 伊東豊雄建築事務所: "伊東豊雄建築設計事務所" };
// まとめない会社：分譲の三井不動産レジデンシャルは、管理の三井不動産レジデンシャルサービスとは別の会社（2026-12-30。売主が管理会社の名前で出ていた）
const KEEP_APART = new Set(["三井不動産レジデンシャル"]);
for (const g0 of groups) {
  if (g0.length < 2) continue;
  const g = REP_FIX[g0[0]] ? [REP_FIX[g0[0]], ...g0.filter((n) => n !== REP_FIX[g0[0]])] : g0;
  const rep = baseCanonical(g[0]);
  const repKey = nameKey(rep);
  for (const name of g.slice(1)) {
    const k = nameKey(baseCanonical(name));
    if (!k || k === repKey || KEEP_APART.has(k)) continue;
    // REIT（投資法人）はスポンサーの会社に寄せない（REITの絞り込み・スポンサー表示から消えないように）
    if (/投資法人/.test(name) && !/投資法人/.test(rep)) continue;
    // 自治体そのもの（◯◯県・◯◯市など）は、自治体でない本体にまとめない
    if (/^(東京都|北海道|(京都|大阪)府|.{1,3}県|.{1,4}[市区町村])$/.test(name) && !/^(東京都|北海道|(京都|大阪)府|.{1,3}県|.{1,4}[市区町村])$/.test(rep)) continue;
    map[k] = rep;
    n++;
  }
}
const sorted = Object.fromEntries(Object.entries(map).sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync("src/domain/companyMerge.json", JSON.stringify(sorted, null, 0).replace(/","/g, '",\n"').replace(/^\{/, "{\n").replace(/\}$/, "\n}\n"), "utf8");
console.log({ groups: groups.filter((g) => g.length > 1).length, merged: n });
