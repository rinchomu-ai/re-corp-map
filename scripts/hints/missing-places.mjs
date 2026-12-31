/**
 * 会社情報があるのに位置のない建物の番号を書き出す（公開前に0に近いか確かめる。2026-12-31）
 *   node scripts/hints/missing-places.mjs <出力.json> → CIDS=<出力.json> で fill-places.ts を 0/4〜3/4 と merge
 */
import { readFileSync, writeFileSync } from "node:fs";
const b = JSON.parse(readFileSync("public/data/hints/index.json", "utf8")).buildings;
const p = JSON.parse(readFileSync("data/curated/building-places.json", "utf8"));
const m = Object.keys(b).filter((c) => b[c][2] == null && !p[c] && /^(way|relation)\//.test(c));
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(m));
console.log("位置のない建物", m.length);
