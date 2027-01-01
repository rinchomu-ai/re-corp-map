// 投資法人の有価証券報告書（EDINET の PDF）の「設計者・構造設計者・施工者・確認検査機関」の一覧表を読む（2027-01-01）
//   node scripts/focus/reit-yuho.mjs → ../re-corp-map-work/edinet/rows.json   手順は docs/効率的な調べ方.md 2.36
// 入力：edinet/<書類番号>.json（pdf-read.mjs の出力。ページごとの [x, y, 文字]）
import { readFileSync as R, writeFileSync as W, readdirSync } from "node:fs";
// 「取得のお知らせ」の横並びの表も読める：node scripts/focus/reit-yuho.mjs ../re-corp-map-work/reitweb/pdf/ → その中の rows.json（reit-press.mjs が使う）
const D = process.argv[2] ?? "../re-corp-map-work/edinet/", sq = (s) => s.normalize("NFKC").replace(/\s+/g, "");
const LAB = [["設計者", /^(?:建物)?設計(?:者|会社|監理者?)/], ["構造", /^構造(?:設計|計算)/], ["施工者", /^施工(?:者|会社)/], ["確認", /^(?:建築)?確認(?:検査)?機関|^(?:建築)?確認検査|^指定確認/], ["検査", /^建築検査/], ["調査", /^調査|^構造計算適合|^判定/], ["名", /^(?:物件名称?|不動産等の名称|名称|物件名)/], ["番", /^(?:物件|番号|物件番号|No\.?|地域|用途|分類|区分)$/]];
// 1物件1ページの形（施工者の欄の右に会社名。物件名称の欄、なければページのいちばん上の文字が建物名）
const right = (it, z) => { const o = []; let x = z[0]; for (const a of it.filter((a) => Math.abs(a[1] - z[1]) <= 2 && a[0] > z[0]).sort((a, b) => a[0] - b[0])) { if (o.length && a[0] - x > 130) break; if (/^(?:設計者|施工者|[(（]?\d?[)）]?NOI|不動産賃貸|用途|構造|PML)/.test(a[2])) break; o.push(a[2]); x = a[0]; } return o.join(""); };
const card = (it) => { const g = it.filter((z) => /^施工(?:者|会社)$/.test(z[2])); if (g.length !== 1) return null; const gc = right(it, g[0]); if (!/[一-龥ァ-ヶ]{2}/.test(gc)) return null; const d = it.find((z) => /^設計(?:者|会社)$/.test(z[2])), nm = it.find((z) => /^物件名称?$/.test(z[2])); const name = nm ? right(it, nm) : it.filter((a) => a[1] < 800 && !/^(?:EDINET|有価証券|.*投資法人)/.test(a[2])).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[2] ?? ""; return { name, design: d ? right(it, d) : "", gc, card: 1 }; };
const all = [], st = {};
for (const f of readdirSync(D).filter((x) => (process.argv[2] ? x !== "rows.json" && /\.json$/.test(x) : /^S100.*\.json$/.test(x)))) {
  const P = JSON.parse(R(D + f)), id = f.slice(0, -5), corp = ((h) => h.match(/(投資法人みらい)/)?.[1] ?? h.match(/([^()（）【】:：]{2,30}?投資法人)/)?.[1] ?? "?")(sq(P.slice(0, 3).flat().map((x) => x[2]).join(""))); let n = 0, pg = 0;
  for (const [pi, p] of P.entries()) {
    const it = p.flatMap(([x, y, s]) => { const m = s.normalize("NFKC").match(/^\s*([A-Z]{1,4}-\d{1,3})\s+(\S.*)$/); return m ? [[x, y, m[1]], [x + 27, y, sq(m[2])]] : [[x, y, sq(s)]]; }).filter((z) => z[2]); const g = it.filter((z) => /^施工(?:者|会社)/.test(z[2])), s0 = it.filter((z) => /^(?:建物)?設計(?:者|会社)/.test(z[2])); const top = g.find((a) => s0.some((b) => Math.abs(a[1] - b[1]) <= 14 && b[0] < a[0])); if (!top) { const c = card(it); if (c) { pg++; n++; all.push({ id, corp, page: pi + 1, num: "", struct: "", ...c }); } continue; }
    // 見出し：施工者の行の上下。列の順に並べる
    const head = new Map(); for (const z of it) if (Math.abs(z[1] - top[1]) <= 16) for (const [k, re] of LAB) if (re.test(z[2]) && !(head.has(k))) { head.set(k, z[0]); break; }
    if (!head.has("名")) continue; const hx = [...head.entries()].sort((a, b) => a[1] - b[1]);
    const hy = Math.min(...it.filter((z) => Math.abs(z[1] - top[1]) <= 16 && LAB.some(([, re]) => re.test(z[2]))).map((z) => z[1])); const cell = it.filter((z) => z[1] < hy - 8 && z[1] > 40); if (cell.length < 4) continue;
    const fq = {}; for (const z of cell) fq[z[0]] = (fq[z[0]] ?? 0) + 1;
    // 列の左端：前の見出しより右で、いちばん左の、よく出てくる x
    const start = hx.map(([k, x], i) => { const lo = i ? hx[i - 1][1] : -9, c = Object.entries(fq).map(([a, b]) => [+a, b]).filter(([a]) => a > lo + (i && hx[i - 1][0] === "番" ? 14 : 4) && a <= x + 6); const mx = Math.max(0, ...c.map((a) => a[1])); return [k, Math.min(x + 6, ...c.filter((a) => a[1] >= Math.max(1, mx * 0.3)).map((a) => a[0])) - 3]; });
    const col = (x) => { let r = null; for (const [k, a] of start) if (x >= a) r = k; return r; };
    // 行：施工者の列の文字を、行の高さの切れ目で分ける（同じ行の物件名称の中心を使う）
    const names = cell.filter((z) => col(z[0]) === "名").sort((a, b) => b[1] - a[1]), nums = cell.filter((z) => col(z[0]) === "番" && /\d/.test(z[2])).sort((a, b) => b[1] - a[1]);
    let an = nums.map((z) => z[1]); if (an.length < 2) { an = []; let b = []; for (const z of names) { if (b.length && b.at(-1) - z[1] > 11.5) { an.push((b[0] + b.at(-1)) / 2); b = []; } b.push(z[1]); } if (b.length) an.push((b[0] + b.at(-1)) / 2); }
    an = [...new Set(an)]; const rows = an.map(() => ({})); for (const z of cell.sort((a, b) => b[1] - a[1] || a[0] - b[0])) { const k = col(z[0]); if (!k || !an.length) continue; let bi = 0; for (let i = 1; i < an.length; i++) if (Math.abs(an[i] - z[1]) < Math.abs(an[bi] - z[1])) bi = i; if (Math.abs(an[bi] - z[1]) > 30) continue; rows[bi][k] = (rows[bi][k] ?? "") + z[2]; }
    pg++; for (const r of rows) if (r["名"] && r["施工者"]) { n++; const m = r["名"].match(/[A-Z]{2,4}-\d{2}/); if (m) { r["番"] = m[0]; r["名"] = r["名"].replace(m[0], ""); } r["名"] = r["名"].replace(/KOKOHOTE(?!L)/, "KOKOHOTEL"); all.push({ id, corp, page: pi + 1, num: r["番"] ?? "", name: r["名"], design: r["設計者"] ?? "", struct: r["構造"] ?? "", gc: r["施工者"] }); }
  }
  st[id] = `${corp} ${pg}ページ ${n}件`;
}
W(D + "rows.json", JSON.stringify(all)); console.log(st); for (const c of new Set(all.map((x) => x.corp))) { const a = all.filter((x) => x.corp === c); console.log("■", c, a.filter((_, i) => i % Math.ceil(a.length / 9) === 0).map((x) => `${x.num}|${x.name}|${x.design}|${x.gc}`).join("  /  ")); }
