// 介護・医療・障害福祉の名簿（pub-pos.mjs parse の結果と番地の座標）を、ov-find.ts などが読む点の形（ov-list/pts.ndjson）にする（2027-01-03。通信なし。docs/効率的な調べ方.md 2.91）
import { createWriteStream, readFileSync } from "node:fs";
const P = "../re-corp-map-work/pp/", J = (f) => JSON.parse(readFileSync(P + f, "utf8")), G = Object.assign({}, ...[1, 2, 3, 4, 5, 6].map((i) => J(`near${i}.json`)));
const key = (x) => { const a = x.addr.normalize("NFKC").replace(/\s+/g, "").replace(/[（(].*?[)）]/g, "").split(/[、,]/)[0]; return (a.startsWith(x.pref) ? a : x.pref + a).slice(0, 60); };
const o = createWriteStream("../re-corp-map-work/ov-list/pts.ndjson"), st = {}; let i = 0;
for (const S of ["care", "med", "wam"]) for (const x of J(S + ".json")) { const q = G[key(x)], g = q?.lng ? q : x.p?.[0] > 120 ? { lng: x.p[0], lat: x.p[1] } : null, own = q?.lng ? "" : "p"; st[S] ??= [0, 0]; st[S][0]++; if (!g?.lng || /グループホーム|共同生活|短期入所/.test(x.kind + x.name)) continue; st[S][1]++; i++;
  o.write(JSON.stringify({ i, x: +(+g.lng).toFixed(6), y: +(+g.lat).toFixed(6), n: x.name, b: null, t: x.kind, a: null, w: null, c: 1, s: S + own, o: x.org, f: x.bld || /\d(?:階|F)|ビル|マンション|号室|[-‐−－ー]\d{3,4}$/.test(x.addr.normalize("NFKC")) ? 1 : 0 }) + "\n"); }
o.end(); console.log("名簿と、番地の位置が分かるもの", st, "点", i);
