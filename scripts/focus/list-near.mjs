// 名簿の点（list-pts.mjs）の当たりから、棟に運営法人を付ける（2027-01-03。docs/効率的な調べ方.md 2.91）→ data/focus/tenants/list-pos.json。--write で書く
import { createReadStream, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const W = "../re-corp-map-work/ov-list/", J = (f) => JSON.parse(readFileSync(f, "utf8")), IDX = J(process.env.BASE ?? "public/data/hints/index.json"), H = IDX.buildings, GP = new Set(JSON.stringify(J("data/curated/building-groups.json").groups).match(/(?:way|relation)\/\d+/g)), rd = (f) => createInterface({ input: createReadStream(W + f) });
const N = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/(?:社会福祉|医療|学校|特定非営利活動|(?:一般|公益)(?:社団|財団))法人(?:社団|財団)?|(?:株式|有限|合同)会社/g, "").replace(/[\s・･.,\-‐－―ー'’&「」()]/g, "").replace(/ヶ/g, "ケ");
const KIND = /特別養護老人ホーム|養護老人ホーム|介護老人保健施設|(?:介護付き?|住宅型)?有料老人ホーム|(?:老人)?デイサービス(?:センター)?|通所介護(?:事業所)?|小規模多機能(?:型居宅介護|ホーム)?|ケアハウス|居宅介護支援(?:事業所|センター)?|訪問看護(?:ステーション)?|訪問介護(?:事業所)?|ヘルパーステーション|ケアプランセンター|指定|クリニック|医院|薬局|歯科/g, core = (s) => N(String(s).normalize("NFKC").replace(KIND, ""));
const sameN = (a, b) => a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a));
const nm = {}; for (const f of readdirSync("public/data/names/r")) for (const [c, v] of Object.entries(J("public/data/names/r/" + f))) nm[c] = v[0]?.[0]; for (const [c, h] of Object.entries(H)) if (h[0]) nm[c] = h[0];
const G = new Map(), K = (x, y) => Math.floor(x * 600) * 100000 + Math.floor(y * 600), pos = { ...J("data/curated/name-only-places.json") }; for (const [c, h] of Object.entries(H)) if (h[2]) pos[c] = [h[2], h[3]];
for (const [c, p] of Object.entries(pos)) { const k = K(p[0], p[1]); (G.get(k) ?? G.set(k, []).get(k)).push([c, p[0], p[1], core(nm[c] ?? ""), (H[c]?.[4] ?? []).map((q) => N(IDX.companies[q[0]][1]))]); }
const at = new Map(); for (const [f, m] of [["hit-0", "中"], ["hit-1", "中"], ["hit-2", "中"], ["hit3d-0", "3D"], ["hit3d-1", "3D"], ["hitn-0", "近"]]) for await (const l of rd(f + ".ndjson")) { const r = JSON.parse(l); if (r[4] >= 60 && !/^(?:roof|carport|garage|shed|greenhouse|house|detached|temple|shrine|church|train_station)$/.test(r[3])) at.set(r[0], [...r, m]); }
const xy = new Map(), Q = []; for await (const l of rd("pts.ndjson")) { const q = JSON.parse(l), k = q.x + "," + q.y; xy.set(k, (xy.get(k) ?? new Set()).add(q.o)); if (at.has(q.i)) Q.push(q); }
const by = {}, out = {}, orgs = new Map(), use = [];
for (const q of Q) { const r = at.get(q.i), c = r[1], m = r.at(-1), org = N(q.o), n = core(q.n); if (GP.has(c)) continue;
  let truth = 0, sameOrg = 0; const X = Math.floor(q.x * 600), Y = Math.floor(q.y * 600); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const [d, x, y, e, os] of G.get((X + i) * 100000 + Y + j) ?? []) { if (Math.hypot((x - q.x) * 91000, (y - q.y) * 111000) > 150) continue; if (sameN(n, e)) truth = d === c ? 1 : truth || -1; if (os.includes(org)) sameOrg = d === c ? 1 : sameOrg || -1; }
  const d = m === "近" ? (r[6] < 5 ? "〜5" : r[6] < 12 ? "〜12" : "12〜") : "", a = r[4] < 150 ? "小" : r[4] < 400 ? "中" : "大", one = xy.get(q.x + "," + q.y).size > 2 ? "多" : "", key = `${q.s}${m}${d}${a}${one}`;
  if (truth) (by[key] ??= [0, 0, 0])[truth === 1 ? 0 : 1]++; if (!truth && !sameOrg) { (by[key] ??= [0, 0, 0])[2]++; use.push([q, r, key]); } }
console.log(Object.entries(by).sort().map(([k, v]) => `${k}: ${v[0]}/${v[0] + v[1]} ${Math.round(v[0] / (v[0] + v[1]) * 100)}% 新${v[2]}`).join("\n"));
// 使う組：400㎡以上で、答え合わせ84%以上の組だけ（3Dだけの棟・小さい棟・同じ位置に3法人以上は使わない）
const OK = /^(?:carep中大|carep近(?:〜5|〜12|12〜)大|care中大|care近(?:〜5|〜12)大|wamp中大|wamp近(?:〜5|〜12|12〜)大|med近(?:〜5|〜12)大)$/;
const ORG = /^(?:社会福祉|医療|社会医療|学校|特定非営利活動|一般社団|公益社団|一般財団|公益財団)法人/, chk = {}, bad = [];
for (const q of Q) { const r = at.get(q.i), c = r[1], h = H[c]; if (!h || r[4] < 400 || r.at(-1) === "3D") continue; const k = q.s + r.at(-1) + (h[0] ? "名前あり" : "名前なし"), op = (h[4] ?? []).filter((z) => z[1] === 4 && ORG.test(IDX.companies[z[0]][1])).map((z) => N(IDX.companies[z[0]][1])); if (!op.length || !ORG.test(q.o)) continue; const ok = op.includes(N(q.o)); (chk[k] ??= [0, 0])[ok ? 0 : 1]++; if (!ok && !h[0]) bad.push(`${q.n}：${q.o}／${IDX.companies[h[4].find((z) => z[1] === 4)[0]][1]}`); }
console.log("運営法人が分かっている棟での答え合わせ", chk, bad.filter((_, i) => i % Math.ceil(bad.length / 12) === 0).join(" ｜ "));
const MULTI = /ビル|マンション|プラザ|タワー|ハイツ|コーポ|荘$|会館|センター|ハウス|メゾン|レジデンス|団地|号棟|住宅/, sk = {}, cand = new Map();
for (const [q, r, k] of use) { if (!OK.test(k)) { continue; } const c = r[1], h = H[c], b = h?.[0] || nm[c] || r[2] || ""; if (r[4] > 8000) { sk.大きすぎ = (sk.大きすぎ ?? 0) + 1; continue; }
  if (b && !MULTI.test(b)) { sk.別の名前 = (sk.別の名前 ?? 0) + 1; continue; } if (!b && (h?.[4] ?? []).some((z) => z[1] === 4 || z[1] === 7)) { sk.別の運営者 = (sk.別の運営者 ?? 0) + 1; continue; }
  const o = cand.get(c) ?? cand.set(c, { b, L: [] }).get(c); if (!o.L.some((z) => N(z[0].o) === N(q.o))) o.L.push([q, r, k]); }
const SRC = { care: ["介護の事業所", "https://www.mhlw.go.jp/stf/kaigo-kouhyou_opendata.html", "厚生労働省「介護サービス情報の公表」"], med: ["医療機関", "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iryouhoken/index.html", "厚生局の医療機関一覧"], wam: ["福祉の事業所", "https://www.wam.go.jp/content/wamnet/pcpub/top/sfkopendata/", "WAM NET「障害福祉サービス等情報公表システム」"] };
let rel = 0; for (const [c, { b, L }] of cand) { if (L.length > 3) { sk["4法人以上"] = (sk["4法人以上"] ?? 0) + 1; continue; } const h = H[c]; out[c] = { name: b, lng: h?.[2] || L[0][0].x, lat: h?.[3] || L[0][0].y, checked_at: "2027-01-03", relations: L.map(([q, r]) => { rel++; const s = SRC[q.s.replace(/p$/, "")]; return { role: "operator", company: q.o, source_url: s[1], note: `入居（${s[0]}）：${s[0]}「${q.n}」の運営法人（${s[2]}）。名簿の位置${r.at(-1) === "近" ? "にいちばん近い棟" : ""}からの推定・未確認` }; }) }; }
console.log("棟", Object.keys(out).length, "関係", rel, "会社の情報がなかった棟", Object.keys(out).filter((c) => !H[c]?.[4]?.length).length, "見送り", sk);
{ const e = Object.values(out); console.log(e.filter((_, i) => i % Math.ceil(e.length / 30) === 0).map((v) => `${v.name || "-"}：${v.relations.map((r) => r.note.match(/「(.+?)」/)[1] + "→" + r.company).join("/")}`).join("、")); }
if (process.argv.includes("--write")) writeFileSync("data/focus/tenants/list-pos.json", "{\n" + Object.entries(out).map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n") + "\n}\n");
