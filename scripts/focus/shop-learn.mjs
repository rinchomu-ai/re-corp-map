// 店・営業所の名前の先頭から会社を決める：同じ書き出しの名前で会社が分かっている棟が十分あり、ほぼ1社に決まるときだけ（2027-01-02・通信なし。docs/効率的な調べ方.md 2.65）
//   node scripts/focus/shop-learn.mjs [--write] → data/focus/tenants/shop-learn.json
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
const P = "../re-corp-map-work/pp/", J = (f) => JSON.parse(readFileSync(f, "utf8")), IDX = J(process.env.BASE ?? "public/data/hints/index.json"), H = IDX.buildings, GP = new Set(JSON.stringify(J("data/curated/building-groups.json").groups).match(/(?:way|relation)\/\d+/g));
const pos = {}; for (const i of [0, 1, 2]) Object.assign(pos, J(`${P}cidpos-${i}.json`)); for (const f of readdirSync("data/ingest/osm")) if (/names.*\.json$/.test(f)) { try { for (const [c, v] of Object.entries(J("data/ingest/osm/" + f).buildings ?? {})) if (v?.lng) pos[c] ??= [v.lng, v.lat]; } catch {} }
const N = (s) => String(s).normalize("NFKC").toLowerCase().replace(/[\s・･.,\-‐－―'’&]/g, ""), CN = (s) => s.normalize("NFKC").replace(/\s|株式会社|有限会社|合同会社/g, "").toLowerCase(), rep = new Map(), reps = new Map();
const NGS = /^name:(?!工場の敷地|近くの会社|地理院地図|PLATEAU)/; // 推定の名前は教師にも相手にもしない
const rows = []; for (const f of readdirSync("public/data/names/r")) for (const [c, v] of Object.entries(J("public/data/names/r/" + f))) for (const [n, s] of v) if (!NGS.test(s)) rows.push([c, n, s]);
for (const [c, h] of Object.entries(H)) if (h[0]) rows.push([c, h[0], "地図"]);
// 教師：その棟の入居・運営の会社のうち、根拠の名前が一致するものは分からないので、1棟1社のものだけを使う
const KN = [], UN = []; for (const [c, n, s] of rows) { const q = (H[c]?.[4] ?? []).filter((z) => z[1] === 4 || z[1] === 5), k = N(n); if (k.length < 3) continue; const cs = [...new Set(q.map((z) => CN(IDX.companies[z[0]][1])))]; for (const z of q) { const a = CN(IDX.companies[z[0]][1]); const m = reps.get(a) ?? reps.set(a, new Map()).get(a); m.set(IDX.companies[z[0]][1], (m.get(IDX.companies[z[0]][1]) ?? 0) + 1); } if (cs.length === 1) KN.push([c, n, k, cs[0]]); else if (!cs.length) UN.push([c, n, k, s]); }
for (const [a, m] of reps) rep.set(a, [...m].sort((x, y) => y[1] - x[1])[0][0]); // 一番多く使われている書き方
const learn = (A) => { const m = new Map(); for (const [c, , k, co] of A) for (let L = 3; L <= Math.min(k.length, 16); L++) { const p = k.slice(0, L), o = m.get(p) ?? m.set(p, new Map()).get(p); (o.get(co) ?? o.set(co, new Set()).get(co)).add(c); } const r = new Map(); for (const [p, o] of m) { let t = 0, b = null, bn = 0; for (const [co, s] of o) { t += s.size; if (s.size > bn) { bn = s.size; b = co; } } if (t >= 4) r.set(p, [b, bn, t]); } return r; };
const ask = (M, k, min, pur) => { for (let L = Math.min(k.length, 16); L >= 3; L--) { const r = M.get(k.slice(0, L)); if (!r) continue; if (r[2] < min) continue; return r[1] / r[2] >= pur ? [r[0], k.slice(0, L), r[1], r[2]] : null; } return null; };
const A = KN.filter((_, i) => i % 2), B = KN.filter((_, i) => !(i % 2)), MA = learn(A); let best;
for (const min of [5, 8, 12]) for (const pur of [0.9, 0.95, 0.98]) { let o = 0, n = 0; for (const [, , k, co] of B) { const r = ask(MA, k, min, pur); if (r) r[0] === co ? o++ : n++; } console.log(min, pur, o, n, ((o / (o + n)) * 100).toFixed(1) + "%"); }
// 店名そのもの（支店名なし）で会社が分かっている棟が3つ以上あり、95%以上が同じ会社のもの
const EX = new Map(); for (const [c, , k, co] of KN) { const o = EX.get(k) ?? EX.set(k, new Map()).get(k); (o.get(co) ?? o.set(co, new Set()).get(co)).add(c); }
const full = (k, co) => { const o = EX.get(k); if (!o) return false; let t = 0; for (const x of o.values()) t += x.size; const b = o.get(co)?.size ?? 0; return b >= 3 && b / t >= 0.95; };
const M = learn(KN), out = {}, cnt = new Map(), HEIGHT = 0;
for (const [c, n, k, s] of UN) { if (GP.has(c)) continue; const r = ask(M, k, 8, 0.95); if (!r) continue;
  if (/^(?:ja岡山|トヨタレンタカー|コンフォートホテル)/.test(r[1])) continue; /* 地域やオーナーで会社が違う */ if (r[1].length < 4 || !full(r[1], r[0])) continue; { const rest = k.slice(r[1].length); if (rest) { const sep = String(n).normalize("NFKC").split(/[\s(]/)[0]; if (!(N(sep) === r[1] && /店|営業所|センター|出張所|SS$/i.test(rest)) && !/^.{1,14}(?:店|支店|営業所|出張所)$/.test(rest)) continue; } }
  // 相手の絞り込み：地図の「店」の記録は幅広く。建物名・工場の敷地は「会社名＋場所＋店・営業所・工場」の形だけ（別会社の子会社を親に付けないため）。役所・住宅・同じ会社がもう付いている棟は入れない
  const tag = /^(?:shop|amenity|leisure|tourism|craft|healthcare|office)=/.test(s), own = r[0].normalize("NFKC").replace(/[\s・･.,\-‐－―'’&]/g, ""), rest = k.slice(own.length);
  if (/[都道府県市区町村]$|機構$|厚生労働省|国土交通省|日本放送協会/.test(r[0]) || /マンション|ハイツ|レジデンス|団地|社宅|寮$|駐車場|跡$|公園|駅$/.test(n)) continue; if (!tag && !(k.startsWith(own) && own.length >= 3 && /^.{0,8}(?:店|支店|営業所|出張所|事業所|支社|工場|物流センター|配送センター|倉庫|本社|本店)$/.test(rest) && !/(?:エンジニアリング|ケミカル|ロジ|サービス|販売|商事|建設|テック|システム|物流(?!センター)|運輸|不動産)/.test(rest))) continue;
  if (/^(?:ドラッグ|スーパー|カラオケ|ホテル|メガネ|クリーニング|コイン)/.test(n.normalize("NFKC")) && r[1].length <= 5) continue; if ((H[c]?.[4] ?? []).some((z) => { const a = CN(IDX.companies[z[0]][1]); return a === r[0] || a.includes(r[0]) || r[0].includes(a); })) continue;
  const p = H[c]?.[2] ? [H[c][2], H[c][3]] : pos[c]; if (!p) continue; const co = rep.get(r[0]), key = r[1] + "→" + co; cnt.set(key, [...(cnt.get(key) ?? []), n]); const o = (out[c] ??= { name: H[c]?.[0] ?? "", lng: p[0], lat: p[1], checked_at: "2027-01-02", relations: [] }); if (o.relations.some((z) => z.company === co)) continue;
  o.relations.push({ role: "operator", company: co, source_url: c.startsWith("pt:") ? "https://www.openstreetmap.org/" : "https://www.openstreetmap.org/" + c, note: `入居（店・営業所）：地図の名前「${n}」。同じ書き出しの店${r[3]}か所のうち${r[2]}か所がこの会社であることからの推定・未確認` }); }
const L = [...cnt].sort((a, b) => b[1].length - a[1].length); console.log("教師", KN.length, "相手", UN.length, "棟", Object.keys(out).length, "情報のなかった棟", Object.keys(out).filter((c) => !H[c]?.[4]?.length).length, "組", L.length);
console.log(L.slice(0, 130).map(([k, v]) => `${k} ${v.length}（${v[0]}）`).join("\n")); writeFileSync(P + "shop-learn.log", L.map(([k, v]) => `${k} ${v.length}（${v.slice(0, 4).join("／")}）`).join("\n"));
if (process.argv.includes("--write")) writeFileSync("data/focus/tenants/shop-learn.json", "{\n" + Object.entries(out).map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n") + "\n}\n");
