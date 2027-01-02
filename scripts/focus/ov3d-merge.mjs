// 3Dだけの棟に当てた4つの結果（ov3d-*.json）を整える：グループホーム・短期入所を外し、同じ棟が重なるときは確かな順（店の表 → 公的名簿 → 同じ市区町村に1社 → 全国に1社）に残す。いちばん近い棟の分は引数に ovn
import { readFileSync, renameSync, writeFileSync } from "node:fs";
const PRE = process.argv[2] ?? "ov3d", seen = new Map(), CN = (s) => s.normalize("NFKC").replace(/\s|株式会社|有限会社|合同会社/g, "").toLowerCase();
for (const k of ["tenants", "pub", "legal", "unique"]) { const f = `data/focus/tenants/${PRE}-${k}.json`, o = JSON.parse(readFileSync(f, "utf8")); let n = 0;
  for (const [c, v] of Object.entries(o)) { v.relations = v.relations.filter((r) => !/グループホーム|短期入所|ショートステイ/.test(r.note) && !seen.get(c)?.has(CN(r.company))); if (!v.relations.length || ((k === "legal" || k === "unique") && seen.has(c))) { delete o[c]; continue; } n++; const s = seen.get(c) ?? seen.set(c, new Set()).get(c); for (const r of v.relations) s.add(CN(r.company)); }
  writeFileSync(f + ".tmp", "{\n" + Object.entries(o).map(([a, b]) => JSON.stringify(a) + ":" + JSON.stringify(b)).join(",\n") + "\n}\n"); renameSync(f + ".tmp", f); console.log(k, n); }
console.log("棟", seen.size);
