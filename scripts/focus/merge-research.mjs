/**
 * 調査結果の JSON を data/focus/research.json に合流する
 *   node scripts/focus/merge-research.mjs <追加.json> [確認日 YYYY-MM-DD（省略時は今日）]
 *
 * 追加.json の形: { "<cid>": { "name": "建物名", "relations": [{ "role", "company", "source_url", "note" }], "unknown": ["general_contractor"], "memo": "...", "completed_year": 2013 } }
 *  - role は developer / owner / operator / property_manager / general_contractor / designer（設計）のいずれか。source_url は必須（ないものは捨てる）
 *  - 同じ役割・同じ会社の関係は重複させない
 *  - 関係が見つかった役割は unknown から外す
 *  - 既にメモがある建物には、新しいメモを追記しない（重複防止）。古い「検索1回で確認できず」メモは置き換える
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [addPath, dateArg] = process.argv.slice(2);
if (!addPath) {
  console.error("使い方: node scripts/focus/merge-research.mjs <追加.json> [YYYY-MM-DD]");
  process.exit(1);
}
const date = dateArg ?? new Date().toISOString().slice(0, 10);
const ROLES = new Set(["developer", "owner", "operator", "property_manager", "general_contractor", "designer"]);
const p = join(import.meta.dirname, "..", "..", "data", "focus", "research.json");
const db = JSON.parse(readFileSync(p, "utf8"));
const add = JSON.parse(readFileSync(addPath, "utf8"));
let n = 0, r = 0;
for (const [cid, b] of Object.entries(add)) {
  const cur = db.buildings[cid] ?? { checked_at: date, unknown: [], name: b.name ?? null, relations: [] };
  for (const x of b.relations ?? []) {
    if (!x.source_url || !ROLES.has(x.role) || !x.company) continue;
    if (cur.relations.some((y) => y.role === x.role && y.company === x.company)) continue;
    cur.relations.push(x);
    r++;
  }
  const u = new Set([...(cur.unknown ?? []), ...(b.unknown ?? [])]);
  for (const x of cur.relations) u.delete(x.role);
  cur.unknown = [...u];
  if (cur.memo && /^検索1回で確認できず/.test(cur.memo)) delete cur.memo;
  if (b.memo && !cur.memo) cur.memo = b.memo;
  if (Number.isInteger(b.completed_year) && !cur.completed_year) cur.completed_year = b.completed_year; // 竣工年（既にあれば上書きしない）
  cur.checked_at = date;
  db.buildings[cid] = cur;
  n++;
}
writeFileSync(p, JSON.stringify(db, null, 1) + "\n");
console.log({ 建物: n, 追加した関係: r, 確認日: date });
