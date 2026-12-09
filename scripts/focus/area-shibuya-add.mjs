/**
 * 渋谷の調査結果を data/focus/pending/area-shibuya.json に追記する（同じ役割・同じ会社は重複させない）
 *   node scripts/focus/area-shibuya-add.mjs <追加.json>   追加.json は pending と同じ形
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const p = join(import.meta.dirname, "..", "..", "data", "focus", "pending", "area-shibuya.json");
const db = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
const add = JSON.parse(readFileSync(process.argv[2], "utf8"));
let r = 0;
for (const [cid, b] of Object.entries(add)) {
  const cur = (db[cid] ??= { name: b.name ?? null, relations: [] });
  for (const x of b.relations ?? []) {
    if (cur.relations.some((y) => y.role === x.role && y.company === x.company)) continue;
    cur.relations.push(x); r++;
  }
  if (b.unknown?.length) cur.unknown = [...new Set([...(cur.unknown ?? []), ...b.unknown])];
  if (b.memo) cur.memo = cur.memo ? cur.memo + "／" + b.memo : b.memo;
  if (b.completed_year && !cur.completed_year) cur.completed_year = b.completed_year;
}
writeFileSync(p, JSON.stringify(db, null, 1) + "\n");
const all = Object.values(db);
console.log({ 追加: r, 建物: all.length, 関係: all.reduce((s, b) => s + b.relations.length, 0) });
