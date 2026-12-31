/**
 * 大学の建物（名前が大学名で始まるもの）→ 設置者（学校法人・国立大学法人・公立大学法人）。2027-01-01
 *   node scripts/focus/uni-rules.mjs <uni.json> <named-rest の出力…> → data/focus/tenants/name-univ.json
 * 大学と設置者の対応は文部科学省「全国大学一覧」（scripts/focus/public-lists/uni.mjs）
 */
import { readFileSync, writeFileSync } from "node:fs";
const J = (f) => JSON.parse(readFileSync(f, "utf8")), N = (s) => s.normalize("NFKC").replace(/[\s　]/g, "").replace(/慶応/g, "慶應");
const [uf, ...files] = process.argv.slice(2), U = Object.entries(J(uf)).map(([k, v]) => [N(k), v]).sort((a, b) => b[0].length - a[0].length);
const H = J("public/data/hints/index.json"), h = H.buildings, own = (c, o) => h[c][4].every((r) => String(H.companies[r[0]][1]) === o), out = {}, miss = {};
// 令和3年度より後に統合・公立化・法人の交代があった大学は、古い設置者になるので使わない
const OLD = /^(?:旭川大学|東京医科歯科大学|東京工業大学|大阪市立大学|大阪府立大学|兵庫医療大学|徳山大学|聖路加|奈良教育大学|奈良女子大学)/;
const NG = /旧|跡|生協|生活協同|店$|店舗|前$|駅|薬局|銀行|郵便|コンビニ|ローソン|セブン|ファミリーマート|歯科医院|アパート|マンション|コーポ|ハイツ|会館前|保育|こども園|幼稚園|交番|サテライト|同窓|校友|ATM|バス|受託|発ベンチャー|前橋店/;
for (const f of files) for (const [cid, r] of Object.entries(J(f))) {
  const s = N(r[0]).replace(/^(?:国立大学法人|公立大学法人|学校法人)/, ""); if (!/大学/.test(s) || NG.test(s) || OLD.test(s) || r[4] < 40) continue;
  const u = U.find(([k]) => s.startsWith(k)); if (!u || /^(?:前|通|東|西|南|北)(?!.*(?:館|棟))/.test(s.slice(u[0].length))) { const k = s.match(/^.*?大学/)[0]; miss[k] = (miss[k] ?? 0) + 1; continue; }
  if (h[cid] && !own(cid, u[1])) continue; // 前に自分が付けた分は残す
  // 「○○大学短期大学部」「附属高校」も同じ法人が設置しているものだけが同じ名前を使う
  out[cid] = { name: r[0], lng: r[2], lat: r[3], relations: [{ role: "operator", company: u[1], source_url: "https://www.mext.go.jp/a_menu/koutou/ichiran/mext_01856.html", note: `建物名の「${u[0]}」の設置者（文部科学省「全国大学一覧」令和3年度）。未確認` }] };
}
writeFileSync("data/focus/tenants/name-univ.json", "{\n" + Object.entries(out).map(([c, v]) => `${JSON.stringify(c)}:${JSON.stringify(v)}`).join(",\n") + "\n}\n");
const e = Object.values(out); console.log("棟", e.length); console.log(e.filter((_, i) => i % Math.ceil(e.length / 30) === 0).map((x) => x.name + "→" + x.relations[0].company).join(" / ")); console.log("当たらない", Object.entries(miss).sort((a, b) => b[1] - a[1]).slice(0, 20).map((x) => x.join("")).join(" "));
