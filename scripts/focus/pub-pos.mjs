// 介護の事業所（介護サービス情報の公表・全種類）と医院・歯科・薬局（厚生局＋医療情報ネット）を、番地の位置で建物に当てる（2027-01-02）
//   node scripts/focus/pub-pos.mjs parse → ../re-corp-map-work/pp/{care,med}.json → opendata で PART=1/3 node abr-geo.mjs ../pp/care.json,../pp/med.json ../pp/g1.json（3つ）
//   → npx tsx scripts/focus/pub-pos-near.ts 1/3（3つ）→ node scripts/focus/pub-pos.mjs measure | write
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
const W = "../re-corp-map-work/", P = W + "pp/", J = (f) => JSON.parse(readFileSync(f, "utf8")), mode = process.argv[2];
const csv = (t) => { const o = []; let r = [], c = "", q = false; for (let i = 0; i < t.length; i++) { const h = t[i]; if (q) { if (h === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += h; } else if (h === '"') q = true; else if (h === ",") { r.push(c); c = ""; } else if (h === "\n") { r.push(c.replace(/\r$/, "")); o.push(r); r = []; c = ""; } else c += h; } if (c || r.length) { r.push(c); o.push(r); } return o; };
const ORG = (s) => { let c = String(s ?? "").normalize("NFKC").replace(/\s+/g, " ").trim().replace(/\(株\)/, "株式会社").replace(/\(有\)/, "有限会社").replace(/\((?:社)?福\)/, "社会福祉法人").replace(/^NPO ?法人/i, "特定非営利活動法人").replace(/\s*(?:理事長|代表|取締役|会長).*$/, ""); if (!/法人|会社|組合/.test(c) || /(?:会|社|院|園|組合) [^ ]{1,3} [^ ]{1,4}$/.test(c) || /共同|など|ほか|[()（）、,・/]/.test(c)) return null; c = c.replace(/ /g, ""); return c.length > 40 || /^(?:株式会社|有限会社|医療法人|社会福祉法人)$/.test(c) ? null : c; };
const key = (x) => { const a = x.addr.normalize("NFKC").replace(/\s+/g, "").replace(/[（(].*?[)）]/g, "").split(/[、,]/)[0]; return (a.startsWith(x.pref) ? a : x.pref + a).slice(0, 60); };
if (mode === "parse") {
  mkdirSync(P, { recursive: true }); const care = [], med = [], seen = new Set();
  for (const f of readdirSync(W + "opendata/kaigo")) { const R = csv(readFileSync(W + "opendata/kaigo/" + f, "utf8").replace(/^\ufeff/, "")), H = R[0].map((x) => x.trim()), i = (n) => H.indexOf(n), a = i("事業所名"), o = i("法人の名称"), d = i("住所"), b = i("方書（ビル名等）"), p = i("都道府県名"), k = i("サービスの種類"); if ([a, o, d, b, p, k].includes(-1)) throw new Error(f);
    for (const r of R.slice(1)) { const org = ORG(r[o]); if (!org || !r[d] || !r[p]) continue; const x = { pref: r[p], addr: r[d], bld: (r[b] ?? "").trim(), name: r[a].normalize("NFKC").trim(), org, kind: r[k] }, q = key(x) + "|" + org; if (seen.has(q + x.name)) continue; seen.add(q + x.name); care.push(x); } }
  for (const x of J(W + "opendata/med.json")) { const org = ORG(x.org); if (org && x.addr) med.push({ pref: x.pref, addr: x.addr, bld: "", name: x.name.normalize("NFKC").trim(), org, kind: "医療" }); }
  writeFileSync(P + "care.json", JSON.stringify(care)); writeFileSync(P + "med.json", JSON.stringify(med)); console.log("介護", care.length, "医療", med.length);
} else {
  const near = Object.assign({}, ...[1, 2, 3].map((i) => J(`${P}near${i}.json`))), IDX = J(process.env.BASE ?? "public/data/hints/index.json"), H = IDX.buildings, GP = new Set(JSON.stringify(J("data/curated/building-groups.json").groups).match(/(?:way|relation)\/\d+/g));
  const N = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/(?:社会福祉|医療|学校|特定非営利活動|(?:一般|公益)(?:社団|財団))法人(?:社団|財団)?|(?:株式|有限|合同)会社/g, "").replace(/ビルディング|ビルヂング|building|bldg\.?/g, "ビル").replace(/[\s・･.,\-‐－―ー'’&「」()]/g, "").replace(/ヶ/g, "ケ");
  const KIND = /特別養護老人ホーム|養護老人ホーム|介護老人保健施設|(?:介護付き?|住宅型)?有料老人ホーム|グループホーム|(?:老人)?デイサービス(?:センター)?|通所介護(?:事業所)?|小規模多機能(?:型居宅介護|ホーム)?|ケアハウス|居宅介護支援(?:事業所|センター)?|訪問看護(?:ステーション)?|訪問介護(?:事業所)?|ヘルパーステーション|ケアプランセンター|指定/g, core = (s) => N(String(s).normalize("NFKC").replace(KIND, ""));
  const bldName = (s) => String(s).normalize("NFKC").replace(/[（(][^)）]*[)）]/g, " ").replace(/[\s、,]*(?:地下|地上|B)?[0-9一二三四五六七八九十]+\s*(?:階|F|f)(?![a-zA-Z]).*$/, "").replace(/[\s\-]*[A-Za-z]?\d{2,4}\s*(?:号室?|室)?\s*$/, "").trim();
  const same = (a, b) => a.length >= 4 && b.length >= 3 && (a.includes(b) || b.includes(a));
  const NG = /^(house|detached|temple|shrine|church|train_station|transportation|greenhouse|parking|industrial|warehouse|farm_auxiliary|barn|apartments|residential|dormitory)$/;
  const out = {}, at = new Map();
  for (const S of ["care", "med"]) { const E = J(P + S + ".json"), truth = [], rest = []; let bld = 0;
    const nm = (q) => q[1] || H[q[0]]?.[0] || ""; // 地図の名前、なければ分かっている名前
    for (const x of E) { const g = near[key(x)]; if (!g?.near.length) continue; x.g = g; const b = N(bldName(x.bld));
      if (b.length >= 4) { const L = g.near.filter((q) => N(nm(q)) === b); if (L.length === 1) { bld++; (at.get(L[0][0]) ?? at.set(L[0][0], []).get(L[0][0])).push([x, "bld", nm(L[0])]); } continue; }
      if (x.bld || /\d(?:階|F)|ビル|マンション|号室/.test(x.addr.normalize("NFKC"))) continue;
      const c = core(x.name), L = g.near.filter((q) => same(c, core(q[1]))); if (L.length === 1) truth.push([x, L[0][0]]); else if (!L.length) rest.push(x); }
    const near1 = (x) => x.g.near, pick = (x, r) => { const L = near1(x), a = L[0], b = L[1]; if (!a || a[6] > r.d || a[5] < r.area || a[5] > 8000 || NG.test(a[7] ?? "")) return null; if (b && b[6] - a[6] < r.gap) return null; if (r.big && L.slice(1).some((q) => q[6] <= 40 && q[5] * r.big > a[5])) return null; return a; };
    for (const [lab, f] of S === "care" ? [["入所・通所", (x) => /ホーム|施設|短期|通所|多機能|入居者|対話|デイ/.test(x.kind)], ["訪問・相談など", (x) => !/ホーム|施設|短期|通所|多機能|入居者|デイ/.test(x.kind)]] : [["医院など", (x) => !/薬局|歯科|デンタル|ファーマシー/.test(x.name)], ["歯科", (x) => /歯科|デンタル/.test(x.name)], ["薬局", (x) => /薬局|ファーマシー/.test(x.name)]]) {
      const T = truth.filter(([x]) => f(x)), R = rest.filter(f), m = (A, r) => { let o = 0, n = 0; for (const [x, c] of A) { const a = pick(x, r); if (a) a[0] === c ? o++ : n++; } return [o, n]; }; let best = null;
      const A = T.filter((_, i) => i % 2 === 0), B = T.filter((_, i) => i % 2); for (const d of [0, 2, 5]) for (const area of [150, 200, 300, 500, 800]) for (const gap of [1, 4, 8]) for (const big of [0, 1, 1.5]) { const r = { d, area, gap, big }, [o, n] = m(A, r); if (o + n < 50 || o / (o + n) < 0.96) continue; const k = new Set(R.flatMap((x) => { const a = pick(x, r); return a && !a[1] ? [a[0]] : []; })).size; if (!best || k > best.k) best = { r, k, 選ぶ用: [o, n] }; }
      const t = best && m(B, best.r), good = t && t[0] / (t[0] + t[1]) >= 0.95; console.log(S, lab, "答え合わせ", T.length, "残り", R.length, best ? JSON.stringify(best) : "条件なし", t ? "別の半分で " + (t[0] / (t[0] + t[1]) * 100).toFixed(1) + "% " + t : "", good ? "使う" : "使わない");
      if (good) for (const x of R) { const a = pick(x, best.r); if (a && !a[1]) (at.get(a[0]) ?? at.set(a[0], []).get(a[0])).push([x, "pi", "", lab]); } }
    console.log(S, "位置あり", E.filter((x) => x.g).length, "建物名で対応", bld); }
  const CN = (s) => s.normalize("NFKC").replace(/\s|株式会社|有限会社/g, "").toLowerCase(), cnt = {}, names = {};
  for (const [c, L] of at) { if (GP.has(c)) continue; const h = H[c], pi = L.filter((z) => z[1] === "pi"), orgs = new Set(pi.map((z) => CN(z[0].org))), g = L[0][0].g, o = { name: L.find((z) => z[2])?.[2] ?? "", lng: g.lng, lat: g.lat, checked_at: "2027-01-02", relations: [] };
    for (const [x, how, bn, lab] of L) { if (how === "pi" && orgs.size > 1) { cnt["2法人で保留"] = (cnt["2法人で保留"] ?? 0) + 1; continue; } const op = how === "pi" && lab !== "訪問・相談など", role = op ? 4 : 5, q = h?.[4] ?? [];
      if (how === "pi" && h?.[0] && !same(core(x.name), core(h[0])) && !same(N(x.org), N(h[0]))) continue; if (op && q.some((z) => z[1] === 4) || !op && how === "pi" && q.some((z) => z[1] === 5) || q.some((z) => CN(IDX.companies[z[0]][1]) === CN(x.org)) || o.relations.some((r) => CN(r.company) === CN(x.org)) || o.relations.length >= 6) continue;
      const src = x.kind === "医療" ? ["医療機関", "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iryouhoken/index.html", "厚生局の医療機関一覧"] : ["介護の事業所", "https://www.mhlw.go.jp/stf/kaigo-kouhyou_opendata.html", "厚生労働省「介護サービス情報の公表」"];
      o.relations.push({ role: "operator", company: x.org, source_url: src[1], note: `${op ? "運営" : `入居（${src[0]}）`}：${src[0]}「${x.name}」の${x.kind === "医療" ? "開設者" : "運営法人"}（${src[2]}）・${how === "bld" ? `建物名「${bn}」と市区町村・位置で対応` : "建物は住所の位置と種類からの推定"}・未確認` }); cnt[how + role] = (cnt[how + role] ?? 0) + 1; if (op && !h?.[0]) names[c] ??= { lng: g.lng, lat: g.lat, names: [[x.name, "name:介護・医療の公表資料の所在地"]] }; }
    if (o.relations.length) out[c] = o; }
  const O = Object.entries(out); console.log("棟", O.length, "情報のなかった棟", O.filter(([c]) => !H[c]).length, cnt, "推定の名前", Object.keys(names).length);
  for (let i = 0; i < 14; i++) { const e = O[Math.floor((i * O.length) / 14)]; if (e) console.log(e[0], e[1].name, "|", e[1].relations[0].company, "|", e[1].relations[0].note.slice(0, 95)); }
  if (mode === "write") { const w = (o) => "{\n" + Object.entries(o).map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n") + "\n}"; writeFileSync("data/focus/tenants/pub-pos.json", w(out) + "\n"); writeFileSync("data/ingest/osm/pub-pos-names.json", `{"source":"厚生労働省「介護サービス情報の公表」・厚生局の医療機関一覧を加工して作成","buildings":${w(names)}}\n`); }
}
