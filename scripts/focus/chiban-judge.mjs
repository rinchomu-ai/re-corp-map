// 地番の地域のマンション名を、名前のない棟に付ける（2027-01-02）→ data/ingest/osm/houjin-names5.json
//   node scripts/focus/chiban-geo.mjs all → npx tsx scripts/focus/chiban-near.ts mn（と ot） → node scripts/focus/chiban-judge.mjs [--write]
// 位置は地番の代表点なので、建物の高さ・点からの距離・ほかの候補との離れ・「同じ番地の名前が1つ」で絞る。条件は地図に名前のある棟での正解率が95%以上のものだけ。
// 会社（入居）は正解率が95%に届く条件がなかったので付けない。
import { readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { cases, same, N, H, J } from "./chiban-lib.mjs";
const TR = new Set(["大阪府", "愛知県", "福岡県", "京都府", "神奈川県", "東京都"]); // 条件を選んだ県。ほかの41県は確かめ用
// [点から棟まで(m)以下, 面積以上, 階の記録以上, 候補の決め方, 高さ(m)以上]
const RULES = { "点が2m以内・60m内の候補が1棟だけ": [2, 150, 0, "only", 0], "点が5m以内・60m内で9m以上の棟が1棟だけ": [5, 150, 0, "only", 9], "点が棟の中・15m以上・次の棟まで20m以上": [0, 60, 0, "gap", 15], "点が棟の中・12m以上・次の棟まで20m以上": [0, 60, 0, "gap", 12] };
const USE = ["点が2m以内・60m内の候補が1棟だけ", "点が5m以内・60m内で9m以上の棟が1棟だけ"]; // 「次の棟まで20m以上」の2条件は名前のある棟では96%でも、地図の推定の名前（別の取り方）との一致が86%だったので使わない
const pick = (c, [D, MIN, F, mode, h]) => { if (c.a.f < F || c.names > 1) return null; const t = h ? c.t.filter((b) => (b[3] ?? 0) >= h) : c.t, b = t[0]; if (!b || !/^(apartments|residential|dormitory|yes)$/.test(b[7] ?? "yes")) return null; if (b[6] > D || b[5] < MIN) return null; if (mode === "only" ? t.length !== 1 : t[1] && t[1][6] - b[6] < 20) return null; return b; };
const C = cases("mn");
const score = (label, keys) => { const r = [[0, 0], [0, 0]], u = new Set(); for (const c of C) { let b = null; for (const k of keys) if ((b = pick(c, RULES[k]))) break; if (!b) continue; if (c.T.length) r[TR.has(c.a.pref) ? 0 : 1][c.T.some((z) => z[0] === b[0]) ? 0 : 1]++; else if (!c.nm(b)) u.add(b[0]); }
  const f = ([o, n]) => `${((100 * o) / (o + n)).toFixed(1)}%(${o}/${o + n})`; console.log(label, "6府県", f(r[0]), "他41県", f(r[1]), "全国", f([r[0][0] + r[1][0], r[0][1] + r[1][1]]), "名前のない棟", u.size); };
for (const k of Object.keys(RULES)) score(k, [k]); score("採用（2つの和）", USE);
const GP = new Set(JSON.stringify(J("data/curated/building-groups.json").groups).match(/(?:way|relation)\/\d+/g));
const OLD = new Set(); for (const n of ["", "2", "3", "4"]) { const f = `data/ingest/osm/houjin-names${n}.json`; if (existsSync(f)) for (const k of Object.keys(J(f).buildings)) OLD.add(k); }
const ALT = {}; for (const f of readdirSync("public/data/names/r")) Object.assign(ALT, J("public/data/names/r/" + f));
const G = new Map(); for (const c of C) { if (c.q.near.some((z) => same(N(c.nm(z)), c.k))) continue; let b = null; for (const k of USE) if ((b = pick(c, RULES[k]))) break; if (!b || c.nm(b) || GP.has(b[0])) continue; (G.get(b[0]) ?? G.set(b[0], []).get(b[0])).push(c); }
const out = {}; let split = 0, old = 0, agree = 0, dis = 0;
for (const [cid, L] of G) { if (L.some((c) => !same(c.k, L[0].k) && c.k !== L[0].k)) { split++; continue; } const c = [...L].sort((x, y) => y.a.n - x.a.n)[0], o = ALT[cid]?.find((z) => z[1].startsWith("name:")); if (o) { same(N(o[0]), c.k) ? agree++ : dis++; continue; } if (OLD.has(cid)) { old++; continue; } out[cid] = { lng: H[cid]?.[2] ?? c.q.lng, lat: H[cid]?.[3] ?? c.q.lat, names: [[c.a.name, "name:国税庁法人番号の本店所在地"]], by: "cb" }; }
console.log("名前を付ける棟", Object.keys(out).length, "うち会社の情報あり", Object.keys(out).filter((k) => H[k]).length, "名前が割れた", split, "前からの推定の名前と同じ", agree, "ちがう", dis, "前の回の分", old);
if (process.argv.includes("--write")) writeFileSync("data/ingest/osm/houjin-names5.json", `{"source":"国税庁法人番号公表サイト（https://www.houjin-bangou.nta.go.jp/）のデータを加工して作成。位置は「街区レベル位置参照情報」（国土交通省、2025年度版 24.0a、https://nlftp.mlit.go.jp/isj/）を加工して使用","buildings":{\n${Object.entries(out).map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n")}\n}}\n`);
