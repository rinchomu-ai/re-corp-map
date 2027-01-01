// 有価証券報告書の「1物件ずつの説明」から、物件名と所在地を取り出す（2027-01-01）→ ../re-corp-map-work/edinet/cards.json
//   node scripts/focus/reit-yuho-cards.mjs   手順は docs/効率的な調べ方.md 2.36
import { readFileSync as R, writeFileSync as W, readdirSync } from "node:fs";
const D = "../re-corp-map-work/edinet/", sq = (s) => s.normalize("NFKC").replace(/\s+/g, "");
const PREF = /^(?:北海道|東京都|京都府|大阪府|.{2,3}県|[^0-9、。・()]{1,7}[市区])/, LB = /^(?:所在地?(?:\((?:住居表示|所在)\))?|\(?住居表示\)?|所在地番|地番)(?:\(注\d*\))?$/;
const NL = /^(?:物件の?名称?|名称|不動産等の名称|ホテル名称|施設名称)(?::.+)?$/, NG = /^(?:EDINET|有価証券|.*投資法人|事務所|特定資産|所在|土地|建物|投資|<?物件|取得|用途|所有|信託|[A-Za-z]{0,4}-?\d{1,5}$|[(（\d]|.*(?:です|ます)。?)/;
const all = [], st = {};
for (const f of readdirSync(D).filter((x) => /^S100.*\.json$/.test(x))) {
  const P = JSON.parse(R(D + f)).map((p) => p.map(([x, y, s]) => [x, y, sq(s)]).filter((z) => z[2])), id = f.slice(0, -5);
  const head = P.slice(0, 3).flat().map((x) => x[2]).join(""), corp = head.match(/(投資法人みらい)/)?.[1] ?? head.match(/([^()（）【】:：]{2,30}?投資法人)/)?.[1] ?? "?", date = head.match(/提出日】(\d{4}年\d{1,2}月\d{1,2}日)/)?.[1] ?? head.match(/提出日】(平成\d+年\d+月\d+日)/)?.[1] ?? "";
  // 一覧表で物件番号の右に何度も出てくる文字＝物件名
  const seen = new Map(); P.forEach((p, pi) => { for (const z of p) if (/^(?:物件番号)?[A-Z]{0,4}-?[A-Z]?\d{1,5}:?$/i.test(z[2])) { const n = p.filter((a) => Math.abs(a[1] - z[1]) <= 2 && a[0] > z[0]).sort((a, b) => a[0] - b[0])[0]; if (n && /[一-龥ァ-ヶA-Za-z]{2}/.test(n[2]) && n[2].length >= 3 && !/株式会社|^.{0,4}[都道府県市区]$|受益権|所有権|月末|^不動産|百万円|総合計|^(?:物件番号|期末|合計|株式|鉄|該当)|^(?:東京|オフィス|商業|住宅|ホテル)/.test(n[2])) (seen.get(n[2]) ?? seen.set(n[2], new Set()).get(n[2])).add(pi); } });
  const isName = (t) => (seen.get(t)?.size ?? 0) >= 2; let n = 0, last = null; const by = new Map();
  P.forEach((p, pi) => {
    const lab = p.some((z) => NL.test(z[2])); const ord = p.slice().sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    for (const z of ord) {
      // 三井不動産アコモデーションファンド（旧 日本アコモデーションファンド）は「1.物件名」の見出し
      if (/アコモデーションファンド/.test(corp) && z[0] < 62) { const q = z[2].match(/^\d{1,3}[.．]([^\d].{2,34})$/); if (q) { last = { name: q[1], pi, y: z[1] }; continue; } }
      if (NL.test(z[2])) { const q = z[2].split(":")[1]; if (q) { last = { name: q, pi, y: z[1] }; continue; } const r = ord.filter((a) => a[0] > z[0] && Math.abs(a[1] - z[1]) <= 8).sort((a, b) => Math.abs(a[1] - z[1]) - Math.abs(b[1] - z[1]) || a[0] - b[0])[0]; if (r) last = { name: r[2], pi, y: z[1] }; continue; }
      const t = z[2].replace(/^(?:■|<?物件番号)?[A-Z]{0,4}-?\d{0,5}[:>]?/, ""); if (!lab) { if (isName(z[2])) last = { name: z[2], pi, y: z[1] }; else if (t !== z[2] && isName(t)) last = { name: t, pi, y: z[1] }; }
      if (!LB.test(z[2])) continue; if (last?.pi !== pi) { const h = ord.filter((a) => a[1] > z[1] + 6 && a[1] < 803).slice(0, 3).find((a) => !NG.test(a[2]) && a[2].length >= 3 && a[2].length <= 34); if (h && h[1] - z[1] <= 125) last = { name: h[2], pi, y: h[1] }; } if (!last || pi - last.pi > 1) continue;
      const near = ord.filter((a) => a[0] > z[0] + 8 && Math.abs(a[1] - z[1]) <= 9 && a[0] - z[0] < 190), top = near.filter((a) => PREF.test(a[2]) && !/株式会社|[。]/.test(a[2])).sort((a, b) => a[0] - b[0])[0]; if (!top) continue;
      let s = top[2]; if (!/番\d+号?|番地?\d*|\d+-\d+/.test(s) || /番\d*$/.test(s)) { const nx = ord.filter((a) => Math.abs(a[0] - top[0]) <= 4 && a[1] < top[1] && top[1] - a[1] <= 15)[0]; if (nx && !PREF.test(nx[2]) && /^[一-龥ぁ-んァ-ヶ0-9\-()、他ほか筆号]+$/.test(nx[2]) && /\d|^号/.test(nx[2])) s += nx[2]; }
      if (!/\d/.test(s)) continue; const jk = /住居表示/.test(z[2]) ? 2 : z[2] === "地番" || z[2] === "所在地番" ? 0 : 1, e = by.get(last.name); if (!e || jk > e.jk && e.page === pi + 1 && e.y - z[1] < 45) { if (!e) n++; by.set(last.name, { ny: last.y, npi: last.pi, id, corp, date, page: pi + 1, name: last.name, addr: s, jk, y: z[1] }); }
    }
  });
  // 階数：その物件の説明の範囲（次の物件名まで、なければ次のページの最初の物件名まで）の「○階建」のいちばん大きい数
  const L = [...by.values()].sort((a, b) => a.npi - b.npi || b.ny - a.ny); L.forEach((c, i) => {
    const nx = L[i + 1], grab = (pi, hi, lo) => (P[pi] ?? []).filter((z) => z[1] <= hi && z[1] > lo).sort((a, b) => Math.round(a[0] / 14) - Math.round(b[0] / 14) || b[1] - a[1]).map((z) => z[2]).join("");
    const fl = (t) => Math.max(0, ...[...t.matchAll(/(?<!地下)(?<!\d)(\d{1,2})階建/g), ...t.matchAll(/地上(\d{1,2})階/g), ...t.matchAll(/(?<![A-Z\d])(\d{1,2})F(?![A-Z])/g)].map((m) => +m[1])); const same = nx && nx.npi === c.npi;
    c.fl = fl(grab(c.npi, c.ny + 4, same ? nx.ny + 4 : 0)) || (!same ? fl(grab(c.npi + 1, 9999, nx && nx.npi === c.npi + 1 ? nx.ny + 4 : 0)) : 0) || null;
    // 延床面積：「延床面積」の右の数。なければ、範囲の中の「○.○○㎡」のいちばん大きい数（階数4以上のとき）
    const rg = (pi, hi, lo) => (P[pi] ?? []).filter((z) => z[1] <= hi && z[1] > lo), num = (t) => { const m = t.match(/(\d{1,3}(?:,\d{3})*\.\d{1,2})(?:㎡|m2)?/); return m ? +m[1].replace(/,/g, "") : 0; };
    const ar = (R) => { for (const z of R) if (/延べ?床面積/.test(z[2])) { const v = num(z[2]) || num(R.filter((a) => a[0] > z[0] && Math.abs(a[1] - z[1]) <= 6).sort((a, b) => a[0] - b[0])[0]?.[2] ?? ""); if (v) return v; } return c.fl >= 4 ? Math.max(0, ...R.filter((z) => /\.\d{2}(?:㎡|m2)/.test(z[2])).map((z) => num(z[2]))) : 0; };
    c.gfa = ar(rg(c.npi, c.ny + 4, same ? nx.ny + 4 : 0)) || (!same ? ar(rg(c.npi + 1, 9999, nx && nx.npi === c.npi + 1 ? nx.ny + 4 : 0)) : 0) || null; });
  // KDX：1物件ずつの説明に階数・延床がなく、「構造・階数」の一覧表にある
  if (/^KDX/.test(corp)) { const T = []; for (const p of P) { if (!p.some((z) => /^構造・階数/.test(z[2])) || !p.some((z) => /^延床面積/.test(z[2]))) continue; const gx = p.find((z) => /^延床面積/.test(z[2]))[0], sx = p.find((z) => /^構造・階数/.test(z[2]))[0], K = p.filter((z) => z[0] < 50 && /^[A-Z]\d{4}$/.test(z[2])).sort((a, b) => b[1] - a[1]);
      for (const k of K) { const near = (z) => K.reduce((m, q) => (Math.abs(q[1] - z[1]) < Math.abs(m[1] - z[1]) ? q : m), K[0]) === k, col = (x0, x1) => p.filter((z) => z[0] >= x0 && z[0] < x1 && near(z)).sort((a, b) => b[1] - a[1]).map((z) => z[2]).join(""); T.push({ n: col(50, 135), g: +(col(gx - 12, gx + 32).replace(/,/g, "").match(/\d+\.\d+/)?.[0] ?? 0), f: Math.max(0, ...[...col(sx - 26, sx + 50).matchAll(/(?<!地下)(?<!\d)(\d{1,2})階建/g)].map((m) => +m[1])) }); } }
    for (const c of L) { const t = T.filter((t) => t.n.startsWith(c.name) || c.name.startsWith(t.n) && t.n.length > 4); const e = t.find((x) => x.n === c.name) ?? (t.length === 1 ? t[0] : null); if (e) { c.fl = e.f || null; c.gfa = e.g || null; c.name = e.n; } } }
  all.push(...L); st[id] = `${corp} ${date} ${n}件`;
}
W(D + "cards.json", JSON.stringify(all)); console.log(st); const C = {}; for (const a of all) (C[a.corp] ??= []).push(a); for (const c in C) console.log("■", c, C[c].filter((_, i) => i % Math.ceil(C[c].length / 5) === 0).map((a) => a.name + "＝" + a.addr).join(" / "));
