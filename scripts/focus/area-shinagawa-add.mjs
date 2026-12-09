/**
 * 品川駅周辺の調査結果を data/focus/pending/area-shinagawa.json に追記する（research.json には触らない）
 *   node scripts/focus/area-shinagawa-add.mjs <追加.json>
 * 追加.json の形は merge-research.mjs と同じ：{ "<cid>": { name, relations:[{role, company, source_url, note}], unknown?, memo? } }
 * 同じ cid・同じ役割・同じ会社は重複させない
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const p = join(import.meta.dirname, "..", "..", "data", "focus", "pending", "area-shinagawa.json");
const cur = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
const add = JSON.parse(readFileSync(process.argv[2], "utf8"));
let r = 0;
for (const [cid, b] of Object.entries(add)) {
  const c = cur[cid] ?? { name: b.name, relations: [] };
  for (const x of b.relations ?? []) {
    if (c.relations.some((y) => y.role === x.role && y.company === x.company)) continue;
    c.relations.push(x);
    r++;
  }
  if (b.unknown) c.unknown = [...new Set([...(c.unknown ?? []), ...b.unknown])].filter((u) => !c.relations.some((x) => x.role === u));
  if (b.memo && !c.memo) c.memo = b.memo;
  if (Number.isInteger(b.completed_year) && !c.completed_year) c.completed_year = b.completed_year;
  cur[cid] = c;
}
writeFileSync(p, JSON.stringify(cur, null, 1) + "\n");
const total = Object.values(cur).reduce((s, b) => s + b.relations.length, 0);
console.log({ 追加した関係: r, 建物数: Object.keys(cur).length, 関係の合計: total });
