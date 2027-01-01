// 有価証券報告書の一覧（edinet/rows.json）を、地図の建物につける（2027-01-01）→ data/focus/tenants/reit-yuho.json
//   node scripts/focus/reit-yuho-match.mjs   手順は docs/効率的な調べ方.md 2.36
// 建物：①投資法人の公式物件一覧で場所が決まっている建物 ②所在地の位置の建物（place.json）③地図で同じ名前が1棟だけの建物
// 所有者：いちばん新しい報告書（2023年6月以降）に載っている物件。底地・敷地だけの物件は入れない
import { readFileSync as R, writeFileSync as W, existsSync } from "node:fs";
import { companySplitter } from "../lib/company-split.mjs";
const D = "../re-corp-map-work/edinet/", OUT = "data/focus/tenants/reit-yuho.json", J = (f) => JSON.parse(R(f));
// 照らし合わせる地図は、この資料を足す前のもの（edinet/base-index.json）。足した後の index.json を読むと、自分の足した所有者を「すでにある」と見て消してしまう
const X = J(existsSync(D + "base-index.json") ? D + "base-index.json" : "public/data/hints/index.json"), rows = J(D + "rows.json");
const B = X.buildings ?? X.items ?? X.hints; const key = (s) => s.normalize("NFKC").replace(/[((]注\d*[))]/g, "").replace(/[((]旧[^))]*[))]/g, "").replace(/[((](?:底地|準共有|区分)[^))]*[))]/g, "").replace(/[\s　・･\-‐－—–'’`.,]/g, "").replace(/ヶ|ケ/g, "ヶ").toLowerCase();
const RE2 = { "ケネディクス・レジデンシャル・ネクスト投資法人": "KDX不動産投資法人", "ケネディクス・オフィス投資法人": "KDX不動産投資法人", "プレミア投資法人": "NTT都市開発リート投資法人", "タカラレーベン不動産投資法人": "MIRARTH不動産投資法人", "日本アコモデーションファンド投資法人": "三井不動産アコモデーションファンド投資法人", "日本賃貸住宅投資法人": "大和証券リビング投資法人", "日本リテールファンド投資法人": "日本都市ファンド投資法人", "MCUBSMidCity投資法人": "日本都市ファンド投資法人", "ケネディクス商業リート投資法人": "KDX不動産投資法人", "伊藤忠アドバンス・ロジスティクス投資法人": "アドバンス・ロジスティクス投資法人", "さくら総合リート投資法人": "スターアジア不動産投資法人", "大江戸温泉リート投資法人": "日本ホテル&レジデンシャル投資法人" };
const cand = new Map(); for (const f of ["reit-official", "reit-located"]) for (const c of J(`data/ingest/portfolio/${f}.json`).candidates) if (c.osm_cid && B[c.osm_cid]) for (const k of [`${c.company}|${key(c.property_name)}`]) (cand.get(k) ?? cand.set(k, new Set()).get(k)).add(c.osm_cid);
const byN = new Map(); for (const [cid, r] of Object.entries(B)) if (r[0]) { const k = key(r[0]); if (k.length >= 4) (byN.get(k) ?? byN.set(k, []).get(k)).push(cid); }
// ちがう番地の物件が同じ棟に付いたら、どちらも使わない（同じ名前で決めた棟は残す）
const dup = new Map(), ban = (a) => a.normalize("NFKC").replace(/[一二三四五六七八九十]+/g, " ").replace(/[^0-9]+/g, " ").trim().split(" ").slice(-2).join("-");
const PL = new Map(); if (existsSync(D + "place.json")) for (const p of Object.values(J(D + "place.json"))) if (p.cid && p.lv !== "名前も一致") (dup.get(p.cid) ?? dup.set(p.cid, new Set()).get(p.cid)).add(ban(p.addr));
 if (existsSync(D + "place.json")) for (const [k, p] of Object.entries(J(D + "place.json"))) { if (p.lng == null) continue; if (p.cid && p.lv !== "名前も一致" && dup.get(p.cid).size > 1) p.cid = null; const i = k.indexOf("|"); PL.set(k.slice(0, i) + "|" + key(k.slice(i + 1)), p); }
const why = (p) => (p?.lv === "測った高さと広さが合う" ? "国の3Dデータの高さ・延床面積" : p?.lv === "広さが合う" ? "延床面積" : p?.lv === "階数と広さが合う" ? "階数・延床面積" : "建物名");
const LAND = /底地|敷地\)|\(敷地|土地/, far = (c, p) => Math.hypot((B[c][2] - p.lng) * 91e3, (B[c][3] - p.lat) * 111e3);
const find = (corp0, name) => { const corp = RE2[corp0] ?? corp0, c1 = cand.get(`${corp}|${key(name)}`); if (c1?.size === 1) return [[...c1][0], "公式"]; const p = PL.get(`${corp0}|${key(name)}`), a = byN.get(key(name)) ?? [];
  if (p?.cid && p.lv === "名前も一致") return [p.cid, "所在地", p]; if (p) { const n = a.filter((c) => far(c, p) < 250); if (n.length === 1) return [n[0], "所在地", p]; if (a.length && !n.length && a.every((c) => far(c, p) > 3000)) a.length = 0; } else if (a.length === 1 && key(name).length >= 6) return [a[0], "名前"];
  if (p?.cid) return [p.cid, "所在地", p]; return null; };
const { GC, one, split, ok } = companySplitter(X);
// 所有者に使う報告書＝法人（改称はまとめる）ごとに、2024年以降の「有価証券報告書」のうちいちばん新しいもの。届出書は一部の物件・取得予定だけなので使わない
const day = (d) => +(d.match(/(\d{4})年(\d+)月(\d+)/)?.slice(1).map((x) => x.padStart(2, "0")).join("") ?? 0), isYuho = new Map(); const cards = J(D + "cards.json"), cnt = {}; for (const c of cards) cnt[c.id] = (cnt[c.id] ?? 0) + 1;
for (const id of Object.keys(cnt)) isYuho.set(id, /提出書類】有価証券報告書/.test(J(D + id + ".json").slice(0, 2).flat().map((z) => z[2]).join("").normalize("NFKC").replace(/\s/g, "")));
const latest = new Map(); for (const c of cards) { const d = day(c.date), k = RE2[c.corp] ?? c.corp, e = latest.get(k); if (c.corp !== "?" && d >= 20240101 && isYuho.get(c.id) && (!e || d > e.d)) latest.set(k, { d, id: c.id }); }
const out = {}, miss = [], bad = new Map(), st = { 行: rows.length, 公式: 0, 所在地: 0, 名前: 0 }; let agree = 0, diff = []; const short = (s) => s.replace(/錢/g, "銭").replace(/株式会社|\s/g, "");
const slot = (cid, name, p) => { const b = B[cid]; return out[cid] ??= { name: b?.[0] || p?.bname || name, lng: b?.[2] ?? p.lng, lat: b?.[3] ?? p.lat, checked_at: "2027-01-01", relations: [] }; };
for (const r of rows) {
  const h = find(r.corp, r.name); if (!h) { miss.push(r); continue; } const [cid, how, p] = h; if (LAND.test(r.name) && !/^.{2,}ビル/.test(r.name)) continue;
  const src = `https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/${r.id}.pdf`, note = `${r.corp}の有価証券報告書 ${r.page}ページ「${r.name}」の欄。建てた当時の会社名のことがあります${how === "名前" ? "（地図の建物とは名前で照合・未確認）" : how === "所在地" ? `（建物は所在地「${p.addr}」と${why(p)}から判断・未確認）` : ""}`;
  const rel = []; for (const [role, v] of [["general_contractor", r.gc], ["designer", r.design]]) for (const p of split(v ?? "")) { const c = one(p.normalize("NFKC")); if (ok(c) || GC.has(c) && GC.get(c) >= 5) rel.push({ role, company: c, source_url: src, note }); else bad.set(c, (bad.get(c) ?? 0) + 1); }
  const gc = rel.filter((x) => x.role === "general_contractor"); if (!rel.length) continue;
  const ex = (B[cid]?.[4] ?? []).filter((q) => q[1] === 1).map((q) => X.companies[q[0]][1]); if (ex.length && gc.length && !(out[cid])) { if (gc.some((g) => ex.some((e) => short(e).includes(short(g.company)) || short(g.company).includes(short(e))))) agree++; else diff.push(`${r.name}: 今=${ex.join("・")} / 報告書=${gc.map((g) => g.company).join("・")}`); }
  st[how]++; const o = slot(cid, r.name, p); for (const x of rel) if (!o.relations.some((y) => y.role === x.role && short(y.company) === short(x.company))) o.relations.push(x);
}
// 所有者
const own = { 件: 0, 新しい: 0, 建物が決まらない: 0 }, per = {}, nf = {}; for (const p of cards) { const corp = RE2[p.corp] ?? p.corp; if (latest.get(corp)?.id !== p.id || LAND.test(p.name) || /発電所|^資産の|株式会社/.test(p.name)) continue; const nm = p.name.replace(/^[<>■:]+|[<>]+$/g, "").replace(/\(注\d*\)/g, ""), h = find(p.corp, nm); if (!h) { own.建物が決まらない++; nf[corp] = (nf[corp] ?? 0) + 1; continue; } const cid = h[0]; own.件++;
  const ex = (B[cid]?.[4] ?? []).filter((q) => q[1] === 3).map((q) => X.companies[q[0]][1].normalize("NFKC").replace(/\s/g, "")); if (ex.some((e) => (RE2[e] ?? e) === corp) || out[cid]?.relations.some((x) => x.role === "owner" && x.company === corp)) continue; own.新しい++; per[corp] = (per[corp] ?? 0) + 1; if (ex.length) own.別の所有者あり = (own.別の所有者あり ?? 0) + 1;
  slot(cid, nm, h[2] ?? p).relations.push({ role: "owner", company: corp, source_url: `https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/${p.id}.pdf`, note: `${p.corp}の有価証券報告書（${p.date}提出）${p.page}ページの保有物件「${nm}」。信託受益権や一部の持分での保有のことがあります${h[1] === "公式" ? "" : h[1] === "名前" ? "（地図の建物とは名前で照合）" : `（建物は所在地「${p.addr}」と${why(h[2])}から判断）`}。未確認` }); }
console.log("使った報告書", [...latest].map(([k, v]) => k + " " + v.d + " " + cnt[v.id] + "件").join(" / ")); console.log("決まらない", nf);
console.log("所有者", own, per);
W(OUT, JSON.stringify(out, null, 1)); W(D + "miss.json", JSON.stringify(miss));
const newGc = Object.entries(out).filter(([c, v]) => v.relations.some((x) => x.role === "general_contractor") && !(B[c]?.[4] ?? []).some((q) => q[1] === 1)).length;
console.log(st, "建物", Object.keys(out).length, "施工が新しくつく", newGc, "見つからない", miss.length, "一致", agree, "ちがう", diff.length); console.log(diff.slice(0, 40).join("\n")); console.log("使わない名前", bad.size, [...bad].sort((a, b) => b[1] - a[1]).slice(0, 50).map((x) => x.join(" ")).join(" | "));
const mc = {}; for (const m of miss) (mc[m.corp] ??= []).push(m.name); for (const c in mc) console.log("未照合", c, mc[c].length, mc[c].slice(0, 12).join("、"));
