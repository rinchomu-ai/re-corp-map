// 名前が国の省庁名で始まる建物・国家公務員の宿舎を「設置者：国」にする（2027-01-02）。入力は named-rest.ts の出力（nr/n1〜3.json）
//   node scripts/focus/kuni-names.mjs → data/ingest/public-facilities/names3.json。手順は docs/効率的な調べ方.md 2.51
import { readFileSync, writeFileSync } from "node:fs";
const W = "../re-corp-map-work/", A = [1, 2, 3].flatMap((i) => { const j = JSON.parse(readFileSync(W + `nr/n${i}.json`, "utf8")); return Array.isArray(j) ? j : Object.entries(j); }), o = new Map(), f = "data/ingest/public-facilities/names3.json"; let old = []; try { old = JSON.parse(readFileSync(f, "utf8")).buildings; } catch {} for (const b of old) o.set(b.cid, b);
for (const [c, a] of A) { const n = a[0].normalize("NFKC").trim(), s = n.replace(/\s/g, ""); if (/旧|跡|保護司|協会|協力会|組合|生協|駐車場|便所|トイレ|店$/.test(s)) continue; const k = /^(?:国土交通省|農林水産省|防衛省|法務省|財務省|環境省|厚生労働省|経済産業省|総務省|気象庁|海上保安庁|国税庁)./.test(s) || /^(?:海上保安庁)$/.test(s) ? "名前が国の省庁名で始まる" : /国家公務員|合同宿舎/.test(s) && !/県|市職員|大学/.test(s) ? "国家公務員の宿舎（合同宿舎）の名前" : null; if (!k) continue;
  o.set(c, { cid: c, name: n, body: "国", note: `建物名「${n}」から判定（${k}。未確認）`, url: "https://www.openstreetmap.org/" + c, lng: a[2], lat: a[3], by: "建物名" }); }
writeFileSync(f, `{"license":"建物名は © OpenStreetMap contributors (ODbL)","buildings":[\n${[...o.values()].map((x) => JSON.stringify(x)).join(",\n")}\n]}\n`); console.log("棟", o.size);
