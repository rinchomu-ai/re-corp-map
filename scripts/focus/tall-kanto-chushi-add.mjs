// 調査結果を追記する小道具: node scripts/focus/tall-kanto-chushi-add.mjs <追加.json>
//   → data/focus/pending/tall-kanto-chushi-research.json に cid ごとに上書きで足す
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const p = new URL("../../data/focus/pending/tall-kanto-chushi-research.json", import.meta.url);
const cur = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
Object.assign(cur, JSON.parse(readFileSync(process.argv[2], "utf8")));
writeFileSync(p, JSON.stringify(cur, null, 1));
console.log(Object.keys(cur).length);
