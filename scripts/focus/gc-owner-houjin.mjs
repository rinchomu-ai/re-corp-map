// 番地の分からないオフィスの施工実績を、題名に入っている会社の登記の所在地で番地にする（2027-01-02）
//   node scripts/focus/gc-owner-houjin.mjs 1/3 〜 3/3（並列）→ join   → ../re-corp-map-work/gc25/addr.json
// 題名の語（「三甲株式会社横浜支店関内ビル」など）と法人名が同じで、市区町村も同じもの。gc24/addr.json（見当の所在地）の裏付けも同時に取る
import { openSync, readSync, fstatSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
const W = "../re-corp-map-work/", D = W + (process.env.GUESS ? process.env.GUESS + "/h-" : "gc25/"); mkdirSync(D.replace(/h-$/, ""), { recursive: true }); const J = (f) => JSON.parse(readFileSync(f, "utf8"));
const N = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/株式会社|有限会社|合同会社|一般社団法人|公益財団法人|一般財団法人|信用組合連合会|\(株\)|㈱|\(有\)/g, "").replace(/[\s・･\-‐‑–—−ー()「」.,、。&'’]/g, "");
const GEN = /^(新築|本社|本店|支店|東京|大阪|名古屋|福岡|札幌|仙台|広島|建築|オフィス|ビル|駅前|中央|日本橋|銀座|新宿|渋谷|第一|第二|開発|計画|センター|研究所|タワー|プラザ|スクエア|設計施工|日本|北海道)$/;
const tok = (t) => { const o = new Set(), s = t.normalize("NFKC").replace(/株式会社|有限会社|\(株\)|\(有\)/g, " ").replace(/\(仮称\)/g, ""); for (const p of [s, ...s.split(/[\s・\/()「」、:]+/)]) for (const q of [p, p.replace(/(新|旧)?(東京|大阪|名古屋|福岡|札幌|仙台|広島|横浜|神戸|京都|北海道|九州)?(新?本社|本店|支店|支社|本部|社屋|事務所|オフィス|研究所|ビルディング|ビル|屋|棟).*$/, ""), p.replace(/(第?[0-9一二三四五]+)?(ビルディング|ビル).*$/, "")]) { const k = N(q); if (k.length >= 3 && !GEN.test(k)) o.add(k); } return [...o]; };
const L = J(W + "gc23/rest-list.json"), G = J(W + (process.env.GUESS ?? "gc24") + "/addr.json"), city = (s) => s.normalize("NFKC").replace(/\s/g, "");
if (process.argv[2] === "join") {
  const hit = [1, 2, 3].flatMap((i) => J(D + `h${i}.json`)), by = new Map(); for (const h of hit.filter((h) => h.t === "L")) (by.get(h.i) ?? by.set(h.i, []).get(h.i)).push(h);
  const out = [], guess = {}; for (const h of hit.filter((h) => h.t === "G")) (guess[h.i] ??= []).push(h.name);
  for (const [i, v] of by) { const m = Math.max(...v.map((x) => x.k.length)), b = v.filter((x) => x.k.length === m), a = new Set(b.map((x) => x.addr.normalize("NFKC").replace(/\s/g, ""))); if (a.size === 1) out.push({ i, pref: b[0].pref, addr: b[0].addr, name: b[0].name }); }
  writeFileSync(D + "addr.json", JSON.stringify(out)); writeFileSync(D + "guess.json", JSON.stringify(guess)); console.log("番地が1つに決まった", out.length, "候補が複数", by.size - out.length, "見当の裏付け", Object.keys(guess).length); process.exit();
}
const [p, n] = process.argv[2].split("/").map(Number), T = new Map(); for (const x of L) for (const k of tok(x.t)) (T.get(k) ?? T.set(k, []).get(k)).push(x);
const KN = (a) => a.normalize("NFKC").replace(/\s/g, "").replace(/番地の?|番|号|丁目/g, "-").replace(/[‐‑–—−ー]/g, "-").replace(/-+/g, "-").replace(/-$/, ""), A = new Map(G.map((g) => [KN(g.addr), g.i]));
const fd = openSync(W + "houjin-dl/zen/00_zenkoku_all_20261130.csv"), size = fstatSync(fd).size, from = Math.floor(size * (p - 1) / n), to = Math.floor(size * p / n), B = Buffer.alloc(1 << 26), out = []; let pos = from, rest = Buffer.alloc(0), first = p > 1;
const line = (l) => { const c = l.split(",").map((z) => z.replace(/^"|"$/g, "")); if (c.length < 24 || c[18]) return; const nm = N(c[6]); const w = T.get(nm); if (w) { const ad = c[9] + c[10] + c[11]; for (const x of w) { const loc = city(x.loc); if (!loc) continue; const pr = c[9].replace(/[都府県]$/, ""), cy = c[10]; const ok = /[市区]/.test(loc) ? (loc.includes(cy) || cy.includes(loc.replace(/^.{2,3}[都道府県]/, "").match(/^.*?[市区]/)?.[0] ?? "##")) : loc.includes(pr) && x.t.normalize("NFKC").includes("本社"); if (ok) out.push({ t: "L", i: x.i, k: nm, name: c[6], pref: c[9], addr: ad }); } }
  const g = A.get(KN((c[9] + c[10] + c[11]).split(/[　\s]/)[0])); if (g !== undefined) out.push({ t: "G", i: g, name: c[6] }); };
while (pos < to + 4096) { const r = readSync(fd, B, 0, Math.min(B.length, to + 4096 - pos), pos); if (!r) break; pos += r; const b = Buffer.concat([rest, B.subarray(0, r)]), e = b.lastIndexOf(10); const s = b.toString("utf8", 0, e).split("\n"); rest = Buffer.from(b.subarray(e + 1)); if (first) { s.shift(); first = false; } s.forEach(line); }
writeFileSync(D + `h${p}.json`, JSON.stringify(out)); console.log(p, out.length);
