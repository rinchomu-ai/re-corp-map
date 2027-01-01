// 階数・延床・測った高さで、物件の棟を決める（2027-01-01）。入力は place-by-height.ts の setsubi/pbh-*.json → setsubi/placed.json
//   node scripts/focus/place-by-height-judge.mjs   答え合わせ（地図に元から名前がある棟を正解にし、名前を隠して当たるか）も出す
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
const D = "../re-corp-map-work/setsubi/", J = (f) => JSON.parse(readFileSync(f, "utf8")), A = readdirSync(D).filter((f) => /^pbh-\d+\.json$/.test(f)).flatMap((f) => J(D + f)), H = J(D + "base-index.json").buildings;
const nk = (s) => (s ?? "").normalize("NFKC").replace(/&amp;/g, "&").replace(/&#0?39;/g, "'").replace(/ビルディング/g, "ビル").replace(/[\s・･\-‐－—–.,'’()（）]/g, "").toLowerCase();
// 1件を決める。hide は答え合わせで名前を隠す棟、without は候補から外す棟（正解がそばにないときの誤りを見る）
export const pick = (p, o, hide, without) => {
  const need = p.gfa / p.fl, c = []; let doubt = false;
  for (const [cid, name, lv, h, f, ar, d] of p.near) {
    if (cid === without || d > o.R) continue; const lab = cid === hide ? null : H[cid]?.[0], nm = cid === hide ? null : name; if ((nm && nk(nm) !== nk(p.name)) || (lab && nk(lab) !== nk(p.name))) continue;
    const r = ar / need; if (r < o.r0 || r > o.r1) continue; const fl = lv ?? f, okF = fl != null ? Math.abs(fl - p.fl) <= o.df : null, okH = h != null ? h >= p.fl * 2.7 && h <= p.fl * 4.4 + 5 : null;
    if (okF === false || okH === false) continue; if (okF === null && okH === null) { doubt = true; continue; } c.push([cid, d, r, okF, okH, h, fl, ar]); }
  return c.length === 1 && !(o.strict && doubt) ? c[0] : null;
};
const use = A.filter((p) => p.gfa > 0 && p.fl >= 3 && p.gfa / p.fl >= 60), truth = use.map((p) => [p, p.near.filter((b) => b[1] && nk(b[1]) === nk(p.name))]).filter(([, t]) => t.length === 1).map(([p, t]) => [p, t[0][0]]);
const kinds = { 住居番号: (p) => p.by === "住居番号", 番地: (p) => p.by === "番地検索", ほか: (p) => p.by !== "住居番号" && p.by !== "番地検索" };
const test = (o, k) => { let a = 0, b = 0, w = 0, n = 0; for (const [p, t] of truth) { if (!k(p)) continue; n++; const q = pick(p, o, t); if (q) q[0] === t ? a++ : b++; if (pick(p, o, null, t)) w++; } return { 件: n, 当たり: a, 外れ: b, 率: +(100 * a / (a + b || 1)).toFixed(1), 正解なしで選ぶ: +(100 * w / (n || 1)).toFixed(1), 新しく決まる: use.filter((p) => !p.cid && k(p) && pick(p, o)).length }; };
const und = A.filter((p) => !p.cid); console.log("物件", A.length, "未定", und.length, "使える", use.filter((p) => !p.cid).length, "正解つき", truth.length);
if (process.argv.includes("--sweep")) for (const [n, k] of Object.entries(kinds)) for (const R of [15, 30, 50]) for (const [r0, r1] of [[0.85, 1.9], [0.9, 1.6]]) for (const strict of [false, true]) console.log(n, R + "m", r0 + "-" + r1, strict ? "厳" : "緩", JSON.stringify(test({ R, r0, r1, strict, df: 1 }, k)));
// --out：決まった棟を edinet/place.json と reitweb/place.json に書き込む（棟が未定の物件だけ。reit-web-place.mjs や reit-yuho-addr.ts を走らせ直したら、これも走らせ直す）
if (process.argv.includes("--out")) {
  const W = "../re-corp-map-work/", O = { R: 30, r0: 0.85, r1: 1.9, df: 1 }, E = J(W + "edinet/place.json"), P = J(W + "reitweb/place.json"), byW = new Map(P.map((p) => ["w|" + p.s + p.id, p])), got = new Map(); let n = 0, clash = 0;
  for (const p of use) { const q = pick(p, O); if (!q) continue; (got.get(q[0]) ?? got.set(q[0], []).get(q[0])).push([p, q]); }
  const cho = (a) => a.normalize("NFKC").replace(/[一二三四五六七八九十]+/g, " ").replace(/[^0-9]+/g, " ").trim().split(" ").slice(-2).join("-"), done = [];
  for (const [cid, v] of got) { const names = new Set(v.map(([p]) => nk(p.name))), ads = new Set(v.map(([p]) => cho(p.addr))); if (names.size > 1 && ads.size > 1) { clash += v.length; continue; } // ちがう物件が同じ棟になったら使わない
    for (const [p, q] of v) { if (p.cid) continue; const r = p.k.startsWith("e|") ? E[p.k.slice(2)] : byW.get(p.k); if (!r || r.cid) continue; r.cid = cid; r.lv = "測った高さと広さが合う"; r.height = q[5]; r.levels = q[6]; r.d = q[1]; n++; done.push(`${p.corp.slice(0, 12)} ${p.name} ${p.fl}階 1階あたり${Math.round(p.gfa / p.fl)}㎡ → ${cid} ${q[5]}m ${q[6]}階 ${q[7]}㎡ ${q[1]}m`); } }
  writeFileSync(W + "edinet/place.json", JSON.stringify(E)); writeFileSync(W + "reitweb/place.json", JSON.stringify(P)); console.log("新しく棟が決まった", n, "重なって外した", clash); done.filter((_, i) => i % Math.ceil(done.length / 14) === 0).forEach((s) => console.log(s));
}
