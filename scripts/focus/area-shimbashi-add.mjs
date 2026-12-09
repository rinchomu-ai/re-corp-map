/**
 * 新橋地区の調査結果を data/focus/pending/area-shimbashi.json に追記する（merge-research.mjs が読める形）
 *   node scripts/focus/area-shimbashi-add.mjs <追加.json>
 * 追加.json: { "<cid>": { name, relations:[{role,company,source_url,note}], unknown:[], memo, completed_year } }
 * 同じ建物は relations を足し合わせ（同じ役割・会社は重複させない）、unknown から見つかった役割を外す
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const p = join(import.meta.dirname, "..", "..", "data", "focus", "pending", "area-shimbashi.json");
const db = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
const add = JSON.parse(readFileSync(process.argv[2], "utf8"));
let r = 0;
for (const [cid, b] of Object.entries(add)) {
  const cur = (db[cid] ??= { name: b.name, relations: [], unknown: [] });
  for (const x of b.relations ?? []) {
    if (cur.relations.some((y) => y.role === x.role && y.company === x.company)) continue;
    cur.relations.push(x); r++;
  }
  const u = new Set([...(cur.unknown ?? []), ...(b.unknown ?? [])]);
  for (const x of cur.relations) u.delete(x.role);
  cur.unknown = [...u];
  if (b.memo) cur.memo = cur.memo ? `${cur.memo}／${b.memo}` : b.memo;
  if (Number.isInteger(b.completed_year)) cur.completed_year ??= b.completed_year;
}
writeFileSync(p, JSON.stringify(db, null, 1) + "\n");
console.log({ 追加した関係: r, 建物: Object.keys(db).length, 関係合計: Object.values(db).reduce((s, b) => s + b.relations.length, 0) });
