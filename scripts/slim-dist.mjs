// 公開用の dist から、配信に要らない大きな部分を取り除く（npm run deploy:pages の build の直後に動く）
// public/data/hints/index.json は、取込スクリプトが読む「全件の索引」（約25MB）で、Cloudflare Pages の1ファイル25MiB上限に近い。
// 画面は分割した ix/ を読むので、配信する index.json は建物（buildings）を除いた軽い版にする（public/ の元ファイルは変えない）。
import { existsSync, readFileSync, writeFileSync, statSync } from "node:fs";
const f = "dist/data/hints/index.json";
if (!existsSync(f)) {
  console.log("slim-dist: index.json なし（何もしない）");
  process.exit(0);
}
if (!existsSync("dist/data/hints/ix/dict.json")) {
  console.error("slim-dist: 分割した索引（ix/dict.json）がないので、index.json を削らず止めます");
  process.exit(1);
}
const before = statSync(f).size;
const j = JSON.parse(readFileSync(f, "utf8"));
j.buildings = {};
writeFileSync(f, JSON.stringify(j) + "\n");
console.log(`slim-dist: hints/index.json ${(before / 1048576).toFixed(1)}MB → ${(statSync(f).size / 1048576).toFixed(1)}MB`);
// 上限（25MiB）を超えるファイルが残っていないか
import { readdirSync } from "node:fs";
import { join } from "node:path";
const LIMIT = 25 * 1048576;
let over = 0;
(function walk(d) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (statSync(p).size >= LIMIT * 0.98) {
      console.error(`上限に近いファイル: ${p} ${(statSync(p).size / 1048576).toFixed(1)}MB`);
      over++;
    }
  }
})("dist");
if (over) process.exit(1);
