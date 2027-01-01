// 上場会社などの有価証券報告書「主要な設備の状況」から、建物の名前・所在地・階数・延床・竣工を読む（2027-01-01・通信なし）
//   node scripts/focus/yuho-setsubi.mjs  （入力 ../re-corp-map-work/setsubi/pdf/*.json → setsubi/rows.json）
// 1棟ぶんの文字は上下の中央がそろっているので、数字が並ぶ行を1棟の真ん中とみて、列ごとに文字のまとまりを割り当てる
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
const D = "../re-corp-map-work/setsubi/", nz = (s) => s.normalize("NFKC").replace(/[\s　]/g, "");
const linesOf = (p) => { const m = new Map(); for (const [x, y, s] of p) { const k = [...m.keys()].find((q) => Math.abs(q - y) <= 2) ?? y; (m.get(k) ?? m.set(k, []).get(k)).push([x, nz(s)]); } return [...m].sort((a, b) => b[0] - a[0]).map(([y, v]) => ({ y, c: v.filter((c) => c[1]).sort((a, b) => a[0] - b[0]) })); };
const NUM = /^[※*＊\[(（△]*[\d,]+(?:\.\d+)?[\])）]*$|^[―－ー‐-]$/, PLACE = /(?:東京都|大阪府|京都府|北海道|[一-龥]{2,3}県|[一-龥ぁ-ん]{1,6}[市区町村])/, NAME = /ビル|タワー|センター|スクエア|プラザ|会館|ガーデン|ホテル|プレイス|テラス|コート|本社|ヒルズ|パーク|館$/;
// 文字の行（上から順）を、真ん中の位置（上から順）に、順番を変えずに割り当てる。まとまりの中央と真ん中のずれの合計が最小になるように
const assign = (rows, mid) => {
  const n = rows.length, k = mid.length, INF = 1e9, dp = Array.from({ length: k + 1 }, () => Array(n + 1).fill(INF)), from = Array.from({ length: k + 1 }, () => Array(n + 1).fill(0)); dp[0][0] = 0;
  for (let j = 1; j <= k; j++) for (let i = 0; i <= n; i++) { if (dp[j - 1][i] + 12 < dp[j][i]) { dp[j][i] = dp[j - 1][i] + 12; from[j][i] = i; } for (let s = Math.max(0, i - 7); s < i; s++) { const c = dp[j - 1][s] + Math.abs((rows[s].y + rows[i - 1].y) / 2 - mid[j - 1]); if (c < dp[j][i]) { dp[j][i] = c; from[j][i] = s; } } }
  if (dp[k][n] >= INF) return null; const out = Array(k); let i = n; for (let j = k; j > 0; j--) { const s = from[j][i]; out[j - 1] = rows.slice(s, i).map((r) => r.t).join(""); i = s; } return { out, cost: dp[k][n] / k };
};
const res = [];
for (const f of readdirSync(D + "pdf").filter((x) => x.endsWith(".json"))) {
  const P = JSON.parse(readFileSync(D + "pdf/" + f, "utf8")).map(linesOf), head = P[0].map((l) => l.c.map((c) => c[1]).join("")).join(""), corp = head.match(/【会社名】(.{2,40}?)【/)?.[1]?.replace(/\(.*$/, "") ?? "", date = head.match(/【提出日】(.{5,14}?日)/)?.[1] ?? "";
  if (!corp || /投資法人/.test(corp)) continue;
  const txt = P.map((p) => p.map((l) => l.c.map((c) => c[1]).join(""))), s = txt.findIndex((p, i) => i > 5 && p.some((t) => /主要な設備の状況】?$/.test(t))); if (s < 0) { console.log(f, corp, "設備の欄なし"); continue; }
  let e = txt.findIndex((p, i) => i >= s && p.some((t) => /設備の新設、?除却等の計画/.test(t))); if (e < 0) e = s + 8; let got = 0;
  for (let i = s; i <= Math.min(e, s + 15, P.length - 1); i++) {
    let L = P[i]; if (i === s) { const q = L.findIndex((l) => /主要な設備の状況】?$/.test(l.c.map((c) => c[1]).join(""))); L = L.slice(q + 1); } if (i === e) { const q = L.findIndex((l) => /設備の新設、?除却等の計画/.test(l.c.map((c) => c[1]).join(""))); if (q >= 0) L = L.slice(0, q); }
    const mids = []; for (const l of L) { const n = l.c.filter((c) => NUM.test(c[1]) && c[0] > 150); if (n.length >= 3 && n.filter((c) => /\d/.test(c[1])).length >= 2) { if (mids.length && mids.at(-1).y - l.y < 9) { if (n.length > mids.at(-1).n.length) mids[mids.length - 1] = { y: l.y, n }; } else mids.push({ y: l.y, n }); } }
    if (!mids.length) continue;
    // 列：数字でない文字の左端をまとめる
    const cells = L.flatMap((l) => l.c.filter((c) => !NUM.test(c[1]) && c[0] < 480).map((c) => ({ x: c[0], y: l.y, t: c[1] }))).filter((c) => c.y <= mids[0].y + 24 && c.y >= mids.at(-1).y - 24), cols = [];
    for (const c of cells.sort((a, b) => a.x - b.x)) { const k = cols.at(-1); if (k && c.x - k.x1 <= 7) { k.v.push(c); k.x1 = c.x; } else cols.push({ x0: c.x, x1: c.x, v: [c] }); }
    const T = cols.map((k) => { const byY = []; for (const c of k.v.sort((a, b) => b.y - a.y || a.x - b.x)) { const l = byY.at(-1); if (l && Math.abs(l.y - c.y) <= 2) l.t += c.t; else byY.push({ y: c.y, t: c.t }); } const a = assign(byY, mids.map((m) => m.y)); return { x: k.x0, a: a?.out ?? [], cost: a?.cost ?? 99 }; });
    const score = (k, re) => k.a.filter((t) => t && re.test(t)).length, nc = [...T].sort((a, b) => score(b, NAME) - score(a, NAME))[0]; if (!nc || !score(nc, NAME)) continue; const pc = [...T].filter((k) => k !== nc).sort((a, b) => score(b, PLACE) - score(a, PLACE))[0];
    mids.forEach((m, j) => { let name = nc.a[j] ?? "", place = ""; const q = name.match(/^(.*?)[(（]([^()（）]*[都道府県市区町村][^()（）]*)[)）]?(.*)$/); if (q && q[1].length > 1) { name = q[1]; place = q[2]; } else if (pc && PLACE.test(pc.a[j] ?? "")) place = pc.a[j]; if (!NAME.test(name) || name.length > 40 || /合計|小計|【|。/.test(name)) return;
      const row = T.map((k) => k.a[j] ?? "").join("|"), all = T.filter((k) => k !== nc).map((k) => k.a[j] ?? "").join("|"); got++;
      res.push({ f: f.slice(0, 8), corp, date, page: i + 1, name: name.replace(/[*※＊]\d*$/g, "").replace(/\(注\).*$/, ""), place: place.replace(/[()（）]/g, ""), co: T[0] !== nc ? (T[0].a[j] ?? "") : "", fl: +(row.match(/地上(\d+)/)?.[1] ?? row.match(/(\d+)階(?!地下)/)?.[1] ?? 0) || null, ym: row.match(/(?:(?:19|20)\d\d年?[\/.]?\d{0,2})|(?:昭和|平成|令和)\d+年/)?.[0] ?? "", nums: m.n.map((c) => c[1]), lease: /賃借|転貸|リース/.test(row), row: all.slice(0, 120) }); });
  }
  console.log(f.slice(0, 8), corp, date, "棟", got);
}
writeFileSync(D + "rows.json", JSON.stringify(res)); console.log("合計", res.length, "所在地あり", res.filter((r) => r.place).length);
