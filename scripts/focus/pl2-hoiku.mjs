// ここdeサーチ全国施設CSV（認可・認可外）の法人設置者を、建物の入居・運営にする（2027-01-02）
//   node scripts/focus/pl2-hoiku.mjs parse            → ../re-corp-map-work/pl2/hoiku.json
//   （opendata で）PART=1/2 node abr-geo.mjs ../pl2/hoiku.json ../pl2/hoiku-g1.json（2/2 も）
//   npx tsx scripts/focus/pl2-near.ts hoiku
//   node scripts/focus/pl2-hoiku.mjs judge [--write]  → data/focus/tenants/hoiku.json
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { unzip } from "../../../re-corp-map-work/opendata/xlsx.mjs";
const W = "../re-corp-map-work/", J = (f) => JSON.parse(readFileSync(f, "utf8"));
const csv = (t) => { const o = []; let r = [], c = "", q = false; for (let i = 0; i < t.length; i++) { const h = t[i]; if (q) { if (h === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += h; } else if (h === '"') q = true; else if (h === ",") { r.push(c); c = ""; } else if (h === "\n") { r.push(c.replace(/\r$/, "")); o.push(r); r = []; c = ""; } else c += h; } return o; };
/** 法人の正式名だけを返す。個人・自治体・種類の分からない名前は null */
const ORG = (name, kind) => { if (/個人|地方公共団体|任意団体/.test(kind)) return null; let c = name.normalize("NFKC").replace(/\s+/g, " ").trim().replace(/\(株\)/, "株式会社").replace(/\(有\)/, "有限会社").replace(/\((?:社)?福\)/, "社会福祉法人").replace(/\(学\)/, "学校法人").replace(/^NPO ?法人/i, "特定非営利活動法人").replace(/\s*(理事長|代表|取締役|園長|管理者).*$/, "").replace(/(法人(?:社団|財団)?|会社) /g, "$1").replace(/ (株式会社|有限会社|合同会社)/g, "$1");
  const P = { 社会福祉法人: "社会福祉法人", 学校法人: "学校法人", 宗教法人: "宗教法人", "NPO法人": "特定非営利活動法人", "NPO 法人": "特定非営利活動法人" }[kind];
  if (!/法人|会社|組合|協同/.test(c)) { if (!P && kind !== "株式会社") return null; c = P ? P + c : null; }
  if (!c || c.length > 40 || /[、,・]\s*(株式会社|有限会社)|共同|など|ほか|[()（）]/.test(c) || /(法人|会|社) [^ a-zA-Z]{1,6}( [^ ]{1,6})?$/.test(c)) return null; return c; };
const N = (s) => String(s).normalize("NFKC").toLowerCase().replace(/ビルディング|ビルヂング|ビルデング|building|bldg\.?/g, "ビル").replace(/[\s・･.,\-‐－―ー'’&「」()]/g, "").replace(/ヶ/g, "ケ");
/** 建物名の欄から階・部屋を外す */
const bldName = (s) => { let t = String(s).normalize("NFKC").trim().replace(/[（(][^)）]*[)）]/g, " "); t = t.replace(/[\s、,]*(?:地下|地上|B)?\d*[0-9一二三四五六七八九十]+\s*(?:階|F|f)(?![a-zA-Z]).*$/, ""); t = t.replace(/[\s\-‐－]*[A-Za-z]?\d{2,4}(?:[\-‐－]\d+)?\s*(?:号室?|室)?\s*$/, "").replace(/[\s\-‐－]*\d+\s*(?:号室|号|室)\s*$/, "").replace(/[\s]*[A-Za-z]\s*号?室\s*$/, "").trim(); return /^\d*$/.test(t) ? "" : t; };

if (process.argv[2] === "parse") {
  mkdirSync(W + "pl2", { recursive: true }); const out = [], seen = new Set();
  const add = (kind, corp, name, pref, city, addr, bld, src) => { const org = ORG(corp, kind); if (!org || !pref || !addr) return; const full = pref + (city ?? "") + addr.normalize("NFKC").replace(/\s/g, ""); const k = full + name + org; if (seen.has(k)) return; seen.add(k); out.push({ pref, city, addr: full, bld: bld ?? "", name, org, src }); };
  for (const x of J(W + "opendata/koko.json")) add(x.kind, x.corp, x.name, x.pref, x.city, x.addr, x.bld, "認可");
  for (const e of unzip(readFileSync(W + "opendata/koko.zip"))) { if (!/認可外/.test(e.name)) continue; for (const r of csv(new TextDecoder("shift_jis").decode(e.data())).slice(1)) { if (r.length < 30 || /停止|廃止/.test(r[21])) continue; add(r[2], r[3], r[1], r[6], r[7], r[8], r[9], "認可外"); } }
  writeFileSync(W + "pl2/hoiku.json", JSON.stringify(out)); console.log("件", out.length, "認可外", out.filter((x) => x.src === "認可外").length, "建物名あり", out.filter((x) => bldName(x.bld)).length);
} else {
  const E = J(W + "pl2/hoiku.json"), near = J(W + "pl2/hoiku-near.json"), X = J(W + "opendata/index-29.json"), IDX = J("public/data/hints/index.json"), H = IDX.buildings, muni = J("public/data/muni.json"), GP = new Set(JSON.stringify(J("data/curated/building-groups.json").groups).match(/(?:way|relation)\/\d+/g));
  const PREFS = "北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県".split(" ");
  const G = 0.05, grid = new Map(), put = (a, b, c) => { const k = `${Math.floor(a / G)},${Math.floor(b / G)}`; (grid.get(k) ?? grid.set(k, []).get(k)).push([a, b, c]); };
  for (const f of J(W + "ksj/p29x/P29-23.geojson").features) put(...f.geometry.coordinates, f.properties.P29_001); for (const g of readdirSync(W + "ksj/p05x").filter((x) => x.endsWith(".geojson"))) for (const f of J(W + "ksj/p05x/" + g).features) put(...f.geometry.coordinates, f.properties.P05_001);
  const full = new Map(), cityName = (c) => { if (!full.has(c)) { const p = PREFS[+c.slice(0, 2) - 1]; const s = (muni[c.replace(/^0/, "")] ?? "").replace(/\s/g, ""); full.set(c, s ? (s.startsWith(p) ? s : p + s) : null); } return full.get(c); };
  const cityNear = (x, y) => { const o = []; const a = Math.floor(x / G), b = Math.floor(y / G); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const z of grid.get(`${a + i},${b + j}`) ?? []) o.push([Math.hypot((z[0] - x) * 91, (z[1] - y) * 111), z[2]]); return [...new Set(o.sort((p, q) => p[0] - q[0]).slice(0, 6).map((z) => cityName(z[1])))]; };
  const idx = new Map(), add = (n, c, x, y) => { const k = N(n); if (k.length < 4) return; const a = idx.get(k) ?? idx.set(k, []).get(k); if (!a.some((z) => z[0] === c)) a.push([c, x, y, n]); };
  for (const [n, L] of Object.entries(J(W + "out/osm-name-index.json"))) for (const b of L) add(n, b.cid, b.lng, b.lat); for (const [c, v] of Object.entries(X.buildings)) if (v[0] && v[2]) add(v[0], c, v[2], v[3]); for (const [c, v] of Object.entries(H)) if (v[0] && v[2]) add(v[0], c, v[2], v[3]);
  const key = (x) => { let a = x.addr.normalize("NFKC").replace(/\s+/g, "").replace(/[（(].*?[)）]/g, "").split(/[、,]/)[0]; return (a.startsWith(x.pref) ? a : x.pref + a).slice(0, 60); };
  const m = (a, b) => Math.hypot((a[0] - b[0]) * 91000, (a[1] - b[1]) * 111000);
  /** 同じ市区町村の同じ名前の建物（1つだけ） */
  const byName = (x, k, p) => { if (k.length < 5 || /^(?:本社|第[一二三\d]+|駅前|中央|共同|新)?(?:ビル|会館|センター|マンション|ハイツ)$/.test(k)) return null; const L = idx.get(k); if (!L) return null;
    const M = p ? L.filter((z) => m([z[1], z[2]], p) <= 150) : L.filter((z) => { z.m ??= cityNear(z[1], z[2]); return z.m.some((c) => c && c === x.pref + x.city); });
    if (!M.length || M.some((z) => m([z[1], z[2]], [M[0][1], M[0][2]]) > 60)) return null; return M[0]; };
  const cnt = {}, inc = (k) => (cnt[k] = (cnt[k] ?? 0) + 1), hits = [], truth = [], rest = [];
  E.forEach((x, i) => { const g = near[i], p = g ? [g.lng, g.lat] : null, b = bldName(x.bld);
    let z = b && p ? byName(x, N(b), p) : null; if (z) { hits.push([x, z[0], z[3], [z[1], z[2]], "bld"]); inc("建物名で対応"); if (g) truth.push([x, g, z[0]]); return; }
    z = byName(x, N(x.name), p); if (z) { hits.push([x, z[0], z[3], [z[1], z[2]], "fac"]); inc("施設名＝建物名"); if (g) truth.push([x, g, z[0]]); return; }
    if (g?.near?.length) rest.push([x, g, b]); else inc("位置なし・当たらない"); });
  // 位置だけで決める条件を、名前で正解の分かるもので測る。near の行は [cid, 名前, 階数, 高さ, 測った階数, 面積, 距離m, 種類]
  const NG = /^(house|detached|temple|shrine|church|train_station|transportation|greenhouse|parking|industrial|warehouse|farm_auxiliary|barn)$/;
  const pick = (g, r) => { const L = g.near, a = L[0], b = L[1]; if (!a || a[6] > r.d || a[5] < r.area || NG.test(a[7] ?? "")) return null; if (b && b[6] - a[6] < r.gap) return null; if (r.big && L.slice(1).some((q) => q[6] <= 40 && q[5] * r.big > a[5])) return null; if (r.lv && (a[4] ?? a[2] ?? (a[3] ? a[3] / 3.2 : 0)) < r.lv) return null; return a; };
  const RULES = []; for (const d of [0, 3, 5, 8, 12]) for (const area of [80, 150, 200, 300, 500]) for (const gap of [1, 4, 8]) for (const big of [0, 1, 1.5]) for (const lv of [0, 3]) RULES.push({ d, area, gap, big, lv });
  const measure = (set, r) => { let ok = 0, ng = 0; for (const [x, g, c] of set) { const a = pick(g, r); if (!a) continue; a[0] === c ? ok++ : ng++; } return [ok, ng]; };
  // 名前の当て方の答え合わせ：位置を使わず市区町村と名前だけで当てた建物が、住所の位置から80m以内か
  for (const [lab, f] of [["建物名", (x) => bldName(x.bld)], ["施設名", (x) => x.name]]) { let ok = 0, ng = 0; E.forEach((x, i) => { const g = near[i], k = f(x); if (!g || !k) return; const z = byName(x, N(k), null); if (!z) return; m([z[1], z[2]], [g.lng, g.lat]) <= 80 ? ok++ : ng++; }); console.log("市区町村＋" + lab + "の答え合わせ", ok, ok + ng, (ok / (ok + ng) * 100).toFixed(1) + "%"); }
  for (const inb of [true, false]) {
    const T = truth.filter(([x]) => !!bldName(x.bld) === inb), R = rest.filter(([, , b]) => !!b === inb);
    let best = null; for (const r of RULES) { const [ok, ng] = measure(T, r); if (ok + ng < 40 || ok / (ok + ng) < 0.955) continue; const n = R.filter(([, g]) => pick(g, r)).length; if (!best || n > best.n) best = { r, n, ok, ng }; }
    // 選び方の偏りを確かめる：偶数行で条件を選び、奇数行で測る
    { let b2 = null; const A = T.filter((_, i) => i % 2 === 0), B = T.filter((_, i) => i % 2 === 1); for (const r of RULES) { const [ok, ng] = measure(A, r); if (ok + ng < 20 || ok / (ok + ng) < 0.955) continue; const n = R.filter(([, g]) => pick(g, r)).length; if (!b2 || n > b2.n) b2 = { r, n }; } if (b2) console.log("  分けた確認", measure(B, b2.r), "認可外だけ", best ? measure(T.filter(([x]) => x.src === "認可外"), best.r) : null); }
    console.log(inb ? "建物名あり（地図に名前なし）" : "建物名なし", "正解データ", T.length, "残り", R.length, best ? JSON.stringify(best) : "95%を超える条件なし");
    if (best) for (const [x, g] of R) { const a = pick(g, best.r); if (a && !a[1] && !inb && x.src === "認可") hits.push([x, a[0], null, [g.lng, g.lat], "pi"]); }
  }
  const out = {}, CN = (s) => s.normalize("NFKC").replace(/\s|株式会社|有限会社/g, "").toLowerCase(); let rel = 0; const kinds = {};
  for (const [x, c, bn, p, how] of hits) { if (GP.has(c)) continue; const h = H[c], q = h?.[4] ?? [];
    // 建物そのものがその施設（建物名＝施設名、または建物名の欄がなく住所の位置から決まる独立した建物）は運営、ほかは入居
    const op = how === "fac" || (how === "pi" && !x.bld.trim()); const role = op ? 4 : 5; if (q.some((z) => z[1] === role)) continue; if (q.some((z) => CN(IDX.companies[z[0]][1]) === CN(x.org))) continue;
    const o = (out[c] ??= { name: h?.[0] || bn || x.name, lng: p[0], lat: p[1], checked_at: "2027-01-02", relations: [] }); if (o.relations.length >= 6 || o.relations.some((r) => CN(r.company) === CN(x.org))) continue;
    const why = how === "bld" ? `建物名「${bn}」と市区町村・位置で対応・未確認` : how === "fac" ? "施設名と建物名が同じため対応・未確認" : "建物は住所の位置と種類からの推定・未確認";
    o.relations.push({ role: "operator", company: x.org, source_url: "https://www.wam.go.jp/kokodesearch/ANN010100E00.do", note: `${op ? "運営" : "入居（保育施設）："}${op ? "：" : ""}${x.src}の保育施設「${x.name}」の設置者（ここdeサーチ）・${why}` }); rel++; kinds[how] = (kinds[how] ?? 0) + 1; }
  for (const k of Object.keys(out)) if (!out[k].relations.length) delete out[k];
  const O = Object.entries(out); console.log(cnt, "棟", O.length, "件", rel, "情報のなかった棟", O.filter(([c]) => !H[c]).length, kinds);
  for (let i = 0; i < 6; i++) { const e = O[Math.floor((i * O.length) / 6)]; if (e) console.log(e[0], e[1].name, "|", e[1].relations[0].company, "|", e[1].relations[0].note.slice(0, 80)); }
  if (process.argv.includes("--write")) writeFileSync("data/focus/tenants/hoiku.json", "{\n" + O.map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n") + "\n}\n");
}
