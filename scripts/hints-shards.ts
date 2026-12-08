/** 公開済みの public/data/hints/index.json から、分割配信用の ix/（辞書＋地域ごと）だけを作る。npx tsx scripts/hints-shards.ts */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shardHintsIndex, type HintsIndexFile } from "../src/domain/hints";

const ROOT = join(import.meta.dirname, "..");
const dir = join(ROOT, "public/data/hints/ix");
const ix = JSON.parse(readFileSync(join(ROOT, "public/data/hints/index.json"), "utf8")) as HintsIndexFile;
const { dict, shards } = shardHintsIndex(ix);
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "dict.json"), JSON.stringify(dict));
let max = 0;
for (const [k, s] of shards) {
  const t = JSON.stringify(s);
  max = Math.max(max, t.length);
  writeFileSync(join(dir, `${k}.json`), t);
}
console.log({ shards: shards.size, buildings: Object.keys(ix.buildings).length, largest_kb: Math.round(max / 1024) });
