// 位置のファイル（{cid:[経度,緯度]}）のうち、まだないものだけを building-places.json の最後に足す
//   node scripts/focus/add-places.mjs <位置.json>
import { readFileSync, writeFileSync } from "node:fs";
const P = "data/curated/building-places.json";
const raw = readFileSync(P, "utf8"), cur = JSON.parse(raw), add = JSON.parse(readFileSync(process.argv[2], "utf8"));
const L = Object.entries(add).filter(([c]) => !cur[c]).map(([c, p]) => `"${c}":[${(+p[0]).toFixed(6)},${(+p[1]).toFixed(6)}]`);
if (L.length) writeFileSync(P, raw.replace(/\s*\}\s*$/, "") + ",\n" + L.join(",\n") + "}\n");
JSON.parse(readFileSync(P, "utf8"));
console.log("位置を足した", L.length);
