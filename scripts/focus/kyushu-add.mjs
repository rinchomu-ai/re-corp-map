// 九州の調査結果（TSV風の行）→ research 形式。 node scripts/focus/kyushu-add.mjs <入力.txt> <出力.json>
// 入力の行: 建物名(gapsの名前そのまま)|役割(g/d/o/dz/op)|会社|出典URL|注記   空行・#行は無視  「!名前|g,d|探した範囲」で見つからない記録
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const R = { g: "general_contractor", d: "developer", o: "owner", dz: "designer", op: "operator", pm: "property_manager" };
const rows = JSON.parse(readFileSync("data/focus/pending/tall-kyushu-gaps.json", "utf8")).buildings;
const out = existsSync(process.argv[3]) ? JSON.parse(readFileSync(process.argv[3], "utf8")) : {};
for (const line of readFileSync(process.argv[2], "utf8").split(/\r?\n/)) {
  if (!line.trim() || line.startsWith("#")) continue;
  const nf = line.startsWith("!");
  const [name, role, company, url, note] = line.replace(/^!/, "").split("|");
  const hit = rows.filter((r) => r.name === name);
  if (!hit.length) { console.log("名前なし:", name); continue; }
  for (const b of hit) {
    const e = (out[b.cid] ??= { name, relations: [], unknown: [], memo: "" });
    if (nf) { for (const k of role.split(",")) { const rr = R[k]; if (!e.unknown.includes(rr)) e.unknown.push(rr); } e.memo = (e.memo ? e.memo + " / " : "") + (company ?? ""); continue; }
    if (!e.relations.some((x) => x.role === R[role] && x.company === company)) e.relations.push({ role: R[role], company, source_url: url, note: note ?? "" });
  }
}
writeFileSync(process.argv[3], JSON.stringify(out, null, 1));
console.log(Object.keys(out).length, "棟");
