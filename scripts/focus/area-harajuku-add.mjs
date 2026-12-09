/**
 * 原宿の調査結果を data/focus/pending/area-harajuku.json に足す（merge-research.mjs が読める形）
 *   node scripts/focus/area-harajuku-add.mjs <追加.json>
 * 追加.json: [{ "cid", "name", "role", "company", "url", "note" }] または { "cid", "name", "unknown": ["general_contractor"], "memo": "..." }
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const p = join(import.meta.dirname, "..", "..", "data", "focus", "pending", "area-harajuku.json");
const db = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
const add = JSON.parse(readFileSync(process.argv[2], "utf8"));
let r = 0;
for (const x of add) {
  const b = (db[x.cid] ??= { name: x.name, relations: [], unknown: [], memo: [] });
  if (x.role && x.company) {
    if (b.relations.some((y) => y.role === x.role && y.company === x.company)) continue;
    b.relations.push({ role: x.role, company: x.company, source_url: x.url ?? "", note: x.note ?? "" });
    b.unknown = b.unknown.filter((u) => u !== x.role);
    r++;
  }
  for (const u of x.unknown ?? []) if (!b.unknown.includes(u) && !b.relations.some((y) => y.role === u)) b.unknown.push(u);
  if (x.memo) b.memo.push(x.memo);
}
writeFileSync(p, JSON.stringify(db, null, 1) + "\n");
const all = Object.values(db);
console.log({ 追加した関係: r, 建物: all.length, 関係計: all.reduce((s, b) => s + b.relations.length, 0) });
