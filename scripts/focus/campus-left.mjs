// 大学・病院・学校・園の敷地の中で、運営者がまだない棟（2027-01-03。通信なし・約1分。docs/効率的な調べ方.md 2.85）
//   ①敷地の名前に法人名・設置者がそのまま入っている（学校法人〇〇、〇〇市立、〇〇県立）
//   ②400m以内に、同じ施設名の敷地・建物で運営者が1つに決まっているものがある
//   ③目で見て決めた表
import { readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
const OUT = process.env.OUT ?? "data/focus/tenants/campus-left.json", O = "../re-corp-map-work/opendata/", J = (f) => JSON.parse(readFileSync(f, "utf8")), IX = J(process.env.INDEX ?? "public/data/hints/index.json"), H = IX.buildings, CO = IX.companies;
const nz = (s) => String(s ?? "").normalize("NFKC").replace(/\s+/g, " ").trim(), key = (s) => nz(s).replace(/^(?:学校法人|医療法人(?:社団|財団)?|社会福祉法人|国立大学法人|公立大学法人|私立|国立|公立)/, "").replace(/[\s・,、.。()（）「」『』-]/g, "");
const MUNI = J("public/data/muni.json");
const PREF = /^(北海道|東京都|京都府|大阪府|.{2,3}県)立/;
// 県から独立した法人が運営する病院・大学がある。病院と大学は「〇〇県立」だけでは決めない
const cities = new Set(JSON.stringify(MUNI).match(/[一-龠ぁ-んァ-ヶ々]{1,6}[市町村]/g) ?? []);
const T = [[/^国立大学法人 ?岐阜大学/, "国立大学法人東海国立大学機構"], [/^国立大学法人 ?三重大学/, "国立大学法人三重大学"], [/^(?:ポリテクセンター|ポリテクカレッジ)/, "独立行政法人高齢・障害・求職者雇用支援機構"], [/^私立慶應義塾|^慶應義塾/, "学校法人慶應義塾"], [/^自由学園/, "学校法人自由学園"], [/^桐朋学園/, "学校法人桐朋学園"], [/^森村学園/, "学校法人森村学園"], [/^立命館守山/, "学校法人立命館"], [/^立教新座/, "学校法人立教学院"], [/^國學院大學/, "学校法人國學院大學"], [/^北里研究所・北里大学/, "学校法人北里研究所"], [/^鯉淵学園/, "公益財団法人農民教育協会"], [/^総合病院国保旭中央病院/, "地方独立行政法人総合病院国保旭中央病院"], [/^桃山学院/, "学校法人桃山学院"], [/^専修大学玉名|^私立専修大学玉名/, null]];
const own = (n) => { const t = T.find(([r]) => r.test(n)); if (t) return [t[1], "表"]; let m = n.match(/^((?:学校法人|社会福祉法人|国立大学法人|公立大学法人|医療法人(?:社団|財団)?) ?[^ 　]{2,20})(?: |$)/); if (m && !/(?:大学病院|保育園|保育所|こども園|幼稚園|高等学校|中学校|小学校|専門学校|病院)$/.test(m[1])) return [m[1].replace(" ", ""), "法人名"];
  if (!/病院|医療センター|大学/.test(n)) { m = n.match(PREF); if (m) return [m[1], "県立"]; m = n.match(/^(?:.{2,3}[都道府県])?(.{1,6}?[市町村])立(?!.*公設民営)/); if (m && cities.has(m[1])) return [m[1], "市町村立"]; } return null; };
const NG = /旧|跡|予定|仮/;
// 近くの同じ名前から決めるときは、施設の種類と運営者の種類が合うものだけ（答え合わせは同じ敷地の棟どうしが多く甘めに出るため。「段上幼稚園→日本郵便」「京都市立病院→学校法人」「飯塚病院→学校法人麻生塾」を見つけた）
const fit = (n, k, c) => { if (/[#;]|学校法人学校法人|有限会社|日本郵便/.test(c)) return false; const pub = /[都道府県市町村区]立|^公立|市民病院|町民病院|^県立|^市立|^町立/.test(n), muni = /^.{1,7}[都道府県市区町村]$/.test(c), edu = /学校法人|^公立大学法人|国立大学法人|国立高等専門学校機構/.test(c), med = /医療法人|医療生活協同組合|厚生|日本赤十字社|済生会|病院機構|医療機構|労働者健康|病院(?:事業団|企業団|組合)|企業団$|健康保険|共済組合|社会福祉法人|(?:一般|公益)?財団法人|(?:一般|公益)?社団法人|地方独立行政法人/.test(c);
  if (/高等専門|大学校$/.test(n) && k === "大学") return edu; if (k === "大学") return /病院/.test(n) ? edu : edu && !pub; if (k === "病院") return pub ? muni || /地方独立行政法人|企業団|病院.*組合|県立病院機構/.test(c) : med || (/大学/.test(n) && edu);
  if (pub || /(?:小学校|中学校)$/.test(n) && !/学園|学院|私立|附属|付属/.test(n)) return muni; if (/幼稚園|保育|こども園/.test(n)) return muni || /^(?:学校法人|社会福祉法人)/.test(c); if (/私立|学園|学院|中学校・高/.test(n)) return edu || /^社会福祉法人/.test(c); if (/高校|高等学校|支援学校|養護学校/.test(n)) return edu || /^.{2,3}[都道府県]$/.test(c); return edu; };
const NM = {}; for (const f of readdirSync("public/data/names/r")) Object.assign(NM, J("public/data/names/r/" + f));
const rows = [], seen = new Set(), put = (r) => { if (seen.has(r[0]) || typeof r[3] !== "number" || !r[5]?.name) return; seen.add(r[0]); rows.push(r); };
for (const f of ["sitefa", "siteunall", "site", "sitex"]) for (const r of J(`${O}${f}.json`)) put(r);
const kind = (p, n) => (/大学|高専|高等専門|短大/.test(n) || /university|college/.test(p.amenity ?? "") ? "大学" : /病院|医療センター/.test(n) || p.amenity === "hospital" ? "病院" : /school|kindergarten/.test(p.amenity ?? "") ? "学校・園" : null);
// 施設名 → 運営者の分かっている地点
const G = new Map(), ops = (c) => [...new Set((H[c]?.[4] ?? []).filter((y) => !y[2] && [3, 4, 7].includes(y[1])).map((y) => y[0]))], reg = (k, x, y, o) => { if (k.length < 4 || !o.length || o.length > 2) return; (G.get(k) ?? G.set(k, []).get(k)).push([x, y, o]); };
for (const r of rows) reg(key(r[5].name), r[3], r[4], ops(r[0])); for (const [c, h] of Object.entries(H)) if (h[1] === "" || h[0]) if (/大学|病院|学校|園|学院|医療/.test(h[0])) reg(key(h[0]), h[2], h[3], ops(c));
const d = (x, y, a, b) => Math.hypot((x - a) * 91000, (y - b) * 111000), out = {}, cnt = {}, yes = new Map(), no = new Map(), big = new Map(); let ok = 0, ng = 0; const bad = {};
for (const [c, n0, , x, y, p, m2] of rows) { const n = nz(p.name), k = kind(p, n); if (!k || NG.test(n)) continue; const known = ops(c);
  let r = own(n); if (r && !r[0]) continue; if (!r) { const near = (G.get(key(n)) ?? []).filter((g) => d(x, y, g[0], g[1]) <= 400 && !(known.length && g[0] === x && g[1] === y)); const s = new Map(); for (const g of near) for (const o of g[2]) s.set(o, (s.get(o) ?? 0) + 1); const t = [...s].sort((a, b) => b[1] - a[1])[0]; if (t && t[1] / near.length >= 0.9 && fit(n, k, CO[t[0]][1])) r = [CO[t[0]][1], "近くの同じ名前"]; }
  if (known.length) { if (r) { const b = (s) => s.replace(/学校法人|社会福祉法人|国立大学法人|株式会社|\s/g, ""); if (known.some((o) => b(CO[o][1]).includes(b(r[0])) || b(r[0]).includes(b(CO[o][1])))) { ok++; cnt["当" + r[1]] = (cnt["当" + r[1]] ?? 0) + 1; } else { ng++; cnt["外" + r[1]] = (cnt["外" + r[1]] ?? 0) + 1; const t = `${n}：${r[0]}≠${CO[known[0]][1]}`; bad[t] = (bad[t] ?? 0) + 1; } } continue; }
  if (H[c]?.[4]?.length || !(m2 >= 60) || (n0 && nz(n0) !== n) || NM[c]?.some((z) => !/敷地/.test(z[1]) && key(z[0]) !== key(n))) continue;
  if (!r) { no.set(n, (no.get(n) ?? 0) + 1); continue; } cnt[r[1]] = (cnt[r[1]] ?? 0) + 1; cnt[k] = (cnt[k] ?? 0) + 1; const t = `${n}→${r[0]}`; yes.set(t, (yes.get(t) ?? 0) + 1); const b = big.get(p.sid ?? n); if (!b || m2 > b[1]) big.set(p.sid ?? n, [c, m2, n]);
  out[c] = { name: n, lng: x, lat: y, checked_at: "2027-01-03", relations: [{ role: "operator", company: r[0], source_url: p.sid ? `https://www.openstreetmap.org/${p.sid}` : "https://www.openstreetmap.org/copyright", note: `運営：敷地の名前「${n}」（OpenStreetMap）の中にある棟で、${r[1] === "近くの同じ名前" ? "400m以内の同じ名前の施設の運営者" : "施設の名前"}からの推定・未確認` }] }; }
const S = (m) => [...m].sort((a, b) => b[1] - a[1]); console.log(Object.keys(out).length, "棟", yes.size, "施設", JSON.stringify(cnt), "答え合わせ 当", ok, "外", ng);
if (process.argv.includes("--list")) { const L = S(yes); console.log(L.slice(0, 60).map((x) => x.join("×")).join("、")); const q = []; for (let i = 60; i < L.length; i += Math.ceil(L.length / 70)) q.push(L[i][0]); console.log(q.join("、")); console.log("\n外れ", Object.entries(bad).sort((a, b) => b[1] - a[1]).slice(0, 40).map((x) => x.join("×")).join("、")); console.log("\n残り", [...no.values()].reduce((a, b) => a + b, 0), S(no).slice(0, 50).map((x) => x.join("×")).join("、")); }
if (process.argv.includes("--write")) { writeFileSync(OUT + ".tmp", "{\n" + Object.entries(out).map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n") + "\n}\n"); renameSync(OUT + ".tmp", OUT); }
