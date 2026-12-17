/**
 * 配信済みの詳細（public/data/hints/r/*.json）から、サーバー用の置き場所 public/data/hd/<番号>.json を作り直す
 * （publish.ts も同じものを作る。publish を全部やり直さずに、詳細の置き場所だけ作るとき用。2026-12-17）
 * 使い方: npx tsx scripts/hints/build-hd.ts
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hintBucket } from "../../src/domain/hintBucket";

const src = "public/data/hints/r";
const out = "public/data/hd";
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const buckets = new Map<number, Record<string, unknown>>();
let n = 0;
for (const f of readdirSync(src)) {
  if (!f.endsWith(".json")) continue;
  const reg = JSON.parse(readFileSync(join(src, f), "utf8")) as { buildings: Record<string, unknown> };
  for (const [cid, b] of Object.entries(reg.buildings)) {
    const k = hintBucket(cid);
    let m = buckets.get(k);
    if (!m) buckets.set(k, (m = {}));
    m[cid] = b;
    n++;
  }
}
for (const [k, m] of buckets) writeFileSync(join(out, `${k}.json`), JSON.stringify(m) + "\n");
console.log({ buildings: n, buckets: buckets.size });
