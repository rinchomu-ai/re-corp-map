// 店名が似ているだけの別会社（scripts/lib/shop-not.mjs の WRONG）を、data/focus/tenants から外す。--write で書く
import { readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { isWrong } from "../lib/shop-not.mjs";
const D = "data/focus/tenants/"; let all = 0;
for (const f of readdirSync(D).filter((f) => f.endsWith(".json"))) { const t = readFileSync(D + f, "utf8"), o = JSON.parse(t), ex = [];
  for (const [c, v] of Object.entries(o)) { if (!v.relations) continue; const k = v.relations.filter((r) => { const n = r.note?.match(/「([^」]+)」/)?.[1], w = n && isWrong(n, r.company); if (w) ex.push(`${n}→${r.company}`); return !w; }); if (k.length === v.relations.length) continue; if (k.length) v.relations = k; else delete o[c]; }
  if (!ex.length) continue; all += ex.length; console.log(f, ex.length, ex.join("、"));
  if (process.argv.includes("--write")) { writeFileSync(D + f + ".tmp", "{\n" + Object.entries(o).map(([a, b]) => JSON.stringify(a) + ":" + JSON.stringify(b)).join(",\n") + "\n}\n"); renameSync(D + f + ".tmp", D + f); } }
console.log("計", all);
