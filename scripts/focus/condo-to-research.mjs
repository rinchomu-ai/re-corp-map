/**
 * condo-navi.mjs の出力（TSV）を、調査記録に合流できる JSON に変換する
 *   node scripts/focus/condo-to-research.mjs <入力.tsv> <出力.json>
 *
 * 規則（推定を事実として載せないため）
 *  - 「対応＝名前」の行だけ関係（施工会社・旧分譲主・管理会社）として登録する。出典はマンションナビの物件ページ
 *  - 「位置・階数」の行は、地図上で名前のない建物で、かつ同じ建物に候補が1件だけのときに限り「メモ」として残す（関係は登録しない）
 *  - 名前のある建物に別名の物件が当たった行、1棟に複数の物件が重なった行は照合違いとして捨てる
 *  - 施工会社の記載がない名前一致の行は「調べたが確認できず（unknown）」として記録する
 *  - 旧分譲主の欄に管理会社（〜サービス）が入っている場合は分譲会社として扱わない
 */
import { readFileSync, writeFileSync } from "node:fs";

const [inPath, outPath] = process.argv.slice(2);
if (!inPath || !outPath) {
  console.error("使い方: node scripts/focus/condo-to-research.mjs <入力.tsv> <出力.json>");
  process.exit(1);
}
const lines = readFileSync(inPath, "utf8").split(/\r?\n/).filter((l) => l.trim());
const rows = lines.slice(1).map((l) => l.split("\t"));
const count = new Map();
for (const r of rows) count.set(r[0], (count.get(r[0]) ?? 0) + 1);

const out = {};
let rel = 0, memo = 0, skipped = 0;
for (const [cid, mapName, , pname, addr, floors, built, seller, gc, manager, how, dist, url] of rows) {
  if (!cid || !url) continue;
  const b = (built ?? "").split("（")[0];
  if (how === "名前") {
    const e = (out[cid] ??= { name: mapName || pname, relations: [], unknown: [] });
    if (gc) {
      e.relations.push({ role: "general_contractor", company: gc.replace(/株式会社/g, "").trim(), source_url: url, note: `${b}築・${floors}階（マンションナビ「${pname}」）。出典はこの1件のみ` });
      rel++;
    } else if (!e.unknown.includes("general_contractor")) e.unknown.push("general_contractor");
    if (seller && !/サービス/.test(seller)) {
      e.relations.push({ role: "developer", company: seller.replace(/株式会社/g, "").trim(), source_url: url, note: "旧分譲主" });
      rel++;
    }
    const managementCompany = (manager ?? "").replace(/株式会社/g, "").trim();
    if (managementCompany && !/^(?:-|－|—|不明|なし|未登録)$/.test(managementCompany)) {
      e.relations.push({ role: "property_manager", company: managementCompany, source_url: url, note: "管理会社（マンションナビ物件概要）" });
      rel++;
    } else if (!e.unknown.includes("property_manager")) e.unknown.push("property_manager");
  } else if (!mapName && count.get(cid) === 1) {
    out[cid] = {
      name: pname,
      relations: [],
      unknown: [],
      memo: `位置と階数が近い物件「${pname}」（${addr}、${floors}階、管理会社 ${manager || "不明"}・旧分譲主 ${seller || "不明"}・施工 ${gc || "不明"}、${url}）と対応する可能性（推定・距離${dist}m）。名前で確認できないため未登録`,
    };
    memo++;
  } else skipped++;
}
writeFileSync(outPath, JSON.stringify(out, null, 1) + "\n");
console.log({ 建物: Object.keys(out).length, 関係: rel, メモ: memo, 捨てた行: skipped });
