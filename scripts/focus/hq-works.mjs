// 「○○本社ビル」の施工実績を、その会社の登記の本店所在地から建物に当てる（2027-01-01）。1：法人を探す（通信なし）
//   for i in 1 2 3; do node scripts/focus/hq-works.mjs $i/3 & done; wait   → hq/houjin-<i>.json
//   node scripts/focus/hq-works.mjs join   → hq/hq.json と、住居番号の入力 opendata/hq-in.json
// 続き：opendata で PART=i/3 node abr-geo.mjs hq-in.json hq-g<i>.json → npx tsx scripts/focus/hq-works-place.ts。手順は docs/効率的な調べ方.md 2.42
import { closeSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
const W = "../re-corp-map-work/", CSV = W + "houjin-dl/zen/00_zenkoku_all_20261130.csv", J = (f) => JSON.parse(readFileSync(f, "utf8"));
const KIND = /株式会社|有限会社|合同会社|合資会社|合名会社|\(株\)|\(有\)|㈱|㈲/g, N = (s) => s.normalize("NFKC").replace(KIND, "").replace(/[\s　・･.,\-‐－―ー'’&「」]/g, "").toLowerCase().replace(/ヶ/g, "ケ").replace(/[髙]/g, "高").replace(/[﨑]/g, "崎");
const HQ = /(?:新|旧)?(?:本社|本店|本部|社屋)/, NG = /改修|解体|耐震|内装|原状|リニューアル|増築|増設|オフィス$|移転|支店|支社|営業所|分室|分館|[2-9]号館|別館|第[2-9二三四]|工場|倉庫|センター|寮|大学|学校|学園|高校|病院|市庁|町役場|役場|警察|消防|県庁|庁舎|研究所|東京本社|大阪本社|名古屋本社|東京本部|大阪本部|地域本部|九州本部|事業本部|プラント|周辺|印刷$/;
const works = J(W + "gc-unmatched-1229.json"), list = [];
for (const [i, w] of works.entries()) { const t = w.title.normalize("NFKC").replace(/\(仮称\)|\(仮\)|「|」|『|』/g, "").trim(), m = t.match(HQ); if (!m || NG.test(t) || /改修|増築|内装|リニューアル/.test(w.type ?? "")) continue;
  let c = t.slice(0, m.index).replace(/^.*?(?:竣工|新築)\s*/, "").replace(/様$|の$/, ""), k = N(c); if (k.length < 3) { c = (w.clients?.[0] ?? "").replace(/様$/, ""); k = N(c); if (k.length < 3) continue; } list.push({ i, t, k }); }
const arg = process.argv[2];
if (arg !== "join") {
  const [p, n] = arg.split("/").map(Number), want = new Set(list.map((x) => x.k)), size = statSync(CSV).size, fd = openSync(CSV, "r"), S = 1 << 25, buf = Buffer.alloc(S), a = Math.floor((size * (p - 1)) / n), e = Math.floor((size * p) / n), out = [];
  let pos = a, rest = Buffer.alloc(0), first = p > 1, stop = false; // 途中から読むときは、最初の半端な行を前の組にまかせる
  while (!stop) { const r = readSync(fd, buf, 0, S, pos); if (!r) break; const start = pos - rest.length, b = Buffer.concat([rest, buf.subarray(0, r)]); pos += r; let q = b.lastIndexOf(10) + 1, s = 0; if (first) { s = b.indexOf(10) + 1; first = false; }
    if (start + s > e) break; rest = Buffer.from(b.subarray(q)); let at = start + s;
    for (const l of b.toString("utf8", s, q).split("\n")) { if (at > e) { stop = true; break; } at += Buffer.byteLength(l) + 1; const m = l.match(/^(?:[^,]*,){6}"([^"]*)"/); if (!m || !want.has(N(m[1]))) continue; const c = l.replace(/"/g, "").split(","); if (c[18] || c[23] === "0") continue; out.push([N(c[6]), c[6], c[9], c[10], c[11], c[1]]); } }
  closeSync(fd); writeFileSync(`${W}hq/houjin-${p}.json`, JSON.stringify(out)); console.log(p, "調べる名前", want.size, "法人", out.length);
} else {
  const by = new Map(); for (const i of [1, 2, 3]) for (const h of J(`${W}hq/houjin-${i}.json`)) (by.get(h[0]) ?? by.set(h[0], []).get(h[0])).push(h);
  const out = [], st = {}, inc = (k) => (st[k] = (st[k] ?? 0) + 1);
  for (const x of list) { const w = works[x.i], all = by.get(x.k) ?? []; if (!all.length) { inc("法人なし"); continue; } const loc = (w.loc ?? "").normalize("NFKC").replace(/\s/g, ""), pf = /[都道府県]$/.test(w.pref ?? "") ? w.pref : null, city = loc.match(/(?:都|道|府|県)?([^都道府県]+?[市区町村])/)?.[1];
    let c = all.filter((h) => (!pf || h[2] === pf)); if (city) c = c.filter((h) => h[3].includes(city) || (h[2] + h[3]).includes(loc.slice(0, 6))); if (!c.length) { inc("県・市がちがう（移転など）"); continue; } if (new Set(c.map((h) => h[2] + h[3] + h[4])).size > 1) { inc("同じ名前が2社以上"); continue; } inc(pf ? "住所が1つ" : "住所が1つ（県の記載なし）");
    out.push({ i: x.i, title: x.t, corp: c[0][1], no: c[0][5], pref: c[0][2], addr: c[0][2] + c[0][3] + c[0][4], city: !!city, scale: w.scale ?? "", area: w.floorArea ?? "", year: w.year ?? "", builders: w.builders, design: w.design ?? "", clients: w.clients, jv: w.jv ?? "", url: w.url, gc: w.gc, extra: w.extra ?? "", type: w.type }); }
  writeFileSync(W + "hq/hq.json", JSON.stringify(out)); writeFileSync(W + "opendata/hq-in.json", JSON.stringify(out.map((o) => ({ pref: o.pref, addr: o.addr })))); console.log("本社の実績", list.length, st); for (let i = 0; i < out.length; i += Math.ceil(out.length / 15)) console.log(out[i].title, "|", out[i].corp, out[i].addr, "|", out[i].scale.slice(0, 40), "|", out[i].area);
}
