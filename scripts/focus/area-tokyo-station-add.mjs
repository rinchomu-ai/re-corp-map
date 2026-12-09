/**
 * 東京駅周辺の調査結果を data/focus/pending/area-tokyo-station.json に追記する（merge-research.mjs が読める形）
 *   node scripts/focus/area-tokyo-station-add.mjs <追加.json>
 * 追加.json の形は merge-research.mjs と同じ: { "<cid>": { name, relations: [{role, company, source_url, note}], unknown: [...], memo } }
 * 同じ建物は関係を足し合わせ、同じ役割・同じ会社は重複させない。
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = join(import.meta.dirname, "..", "..", "data", "focus", "pending", "area-tokyo-station.json");
const db = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
const add = JSON.parse(readFileSync(process.argv[2], "utf8"));
// キーが cid でなく建物名のときは、地区の一覧（data/focus/tokyo-station.json）から同じ名前の建物を引く（1件に決まるときだけ）
const areaRows = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "data", "focus", "tokyo-station.json"), "utf8")).rows;
let nb = 0, nr = 0;
for (let [cid, b] of Object.entries(add)) {
  if (!/^(way|relation|node)\//.test(cid)) {
    const m = areaRows.filter((r) => r.name === cid);
    if (m.length !== 1) {
      console.error(`建物名で決まらない（${m.length}件）: ${cid}`);
      continue;
    }
    b = { name: cid, ...b };
    cid = m[0].cid;
  }
  const cur = db[cid] ?? { name: b.name ?? null, relations: [], unknown: [], memo: "" };
  if (!db[cid]) nb++;
  for (const x of b.relations ?? []) {
    if (cur.relations.some((y) => y.role === x.role && y.company === x.company)) continue;
    cur.relations.push(x);
    nr++;
  }
  const u = new Set([...(cur.unknown ?? []), ...(b.unknown ?? [])]);
  for (const x of cur.relations) u.delete(x.role);
  cur.unknown = [...u];
  if (b.memo) cur.memo = cur.memo ? `${cur.memo}／${b.memo}` : b.memo;
  if (Number.isInteger(b.completed_year)) cur.completed_year ??= b.completed_year;
  db[cid] = cur;
}
writeFileSync(OUT, JSON.stringify(db, null, 1) + "\n");
const all = Object.values(db);
console.log({ 新しい建物: nb, 追加した関係: nr, 合計建物: all.length, 合計関係: all.reduce((s, b) => s + b.relations.length, 0) });
