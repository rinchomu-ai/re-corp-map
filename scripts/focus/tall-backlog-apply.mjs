/**
 * tall-backlog.json の各棟に relations を書き足したら、これを実行する。
 *   node scripts/focus/tall-backlog-apply.mjs [--merge]
 * 書き足し方（items の1棟に追加）:
 *   "relations": [{ "role": "general_contractor|developer", "company": "会社名", "source_url": "出典URL", "note": "竣工年など" }]
 * やること:
 *  1. 出典URLと会社名のある関係だけを取り出し、data/focus/pending/tall-backlog-filled.json に出す（merge-research.mjs の入力形）
 *  2. 埋まった棟を tall-backlog.json から外す（役割が残る棟は need を減らして残す）
 *  3. --merge を付けると merge-research.mjs まで実行して research.json に合流する（既定は出すだけ＝点検してから合流）
 * 出典のない関係は捨てる。個人名らしいものは人が点検で外す。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const dir = join(import.meta.dirname, "..", "..", "data", "focus", "pending");
const bp = join(dir, "tall-backlog.json");
const bl = JSON.parse(readFileSync(bp, "utf8"));
const ROLES = new Set(["general_contractor", "developer"]);
const out = {};
let rel = 0;
const rest = [];
for (const it of bl.items) {
  // completed_year だけ入れた棟も取り込む
  const ok = (it.relations ?? []).filter((x) => ROLES.has(x.role) && x.company && /^https?:\/\//.test(x.source_url ?? ""));
  if (!ok.length) { rest.push(it); continue; }
  const got = new Set(ok.map((x) => x.role));
  out[it.cid] = { name: it.name, relations: ok.map(({ role, company, source_url, note }) => ({ role, company, source_url, note: note ?? "" })), unknown: it.need.filter((r) => !got.has(r)), ...(Number.isInteger(it.completed_year) ? { completed_year: it.completed_year } : {}) };
  rel += ok.length;
  const need = it.need.filter((r) => !got.has(r));
  if (need.length) rest.push({ ...it, need, relations: undefined });
}
bl.items = rest;
bl.summary = {};
for (const it of rest) bl.summary[it.status] = (bl.summary[it.status] ?? 0) + 1;
if (rel) {
  const fp = join(dir, "tall-backlog-filled.json");
  writeFileSync(fp, JSON.stringify(out, null, 1) + "\n");
  writeFileSync(bp, JSON.stringify(bl, null, 1) + "\n");
  console.log({ 建物: Object.keys(out).length, 関係: rel, 出力: fp });
  if (process.argv.includes("--merge")) {
    const r = spawnSync("node", [join(import.meta.dirname, "merge-research.mjs"), fp], { stdio: "inherit" });
    process.exit(r.status ?? 0);
  }
} else console.log("書き足された関係はありません");
