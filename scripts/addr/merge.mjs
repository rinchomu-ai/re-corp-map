/** 追加で計算した住所を足す：node scripts/addr/merge.mjs <addr フォルダ> <追加フォルダ> <追加の対象.json> → 続けて build.ts */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
const J = (f) => JSON.parse(readFileSync(f, "utf8"));
const [dir, add, tgt] = process.argv.slice(2);
let n = 0;
for (const f of readdirSync(add).filter((f) => /^\d\d\.json$/.test(f))) { const z = J(`${add}/${f}`); n += Object.keys(z).length; writeFileSync(`${dir}/${f}`, JSON.stringify({ ...(existsSync(`${dir}/${f}`) ? J(`${dir}/${f}`) : {}), ...z })); }
writeFileSync(`${dir}/tgt.json`, JSON.stringify({ ...J(`${dir}/tgt.json`), ...J(tgt) }));
console.log("足した", n);
