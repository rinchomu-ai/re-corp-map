// 有価証券報告書の一覧（edinet/rows.json）を、地図の建物につける（2027-01-01）→ data/focus/tenants/reit-yuho.json
//   node scripts/focus/reit-yuho-match.mjs   手順は docs/効率的な調べ方.md 2.36
// 建物：①投資法人の公式物件一覧で場所が決まっている建物 ②所在地の位置の建物（place.json）③地図で同じ名前が1棟だけの建物
// 所有者：いちばん新しい報告書（2023年6月以降）に載っている物件。底地・敷地だけの物件は入れない
import { readFileSync as R, writeFileSync as W, existsSync } from "node:fs";
const D = "../re-corp-map-work/edinet/", OUT = "data/focus/tenants/reit-yuho.json", J = (f) => JSON.parse(R(f));
// 照らし合わせる地図は、この資料を足す前のもの（edinet/base-index.json）。足した後の index.json を読むと、自分の足した所有者を「すでにある」と見て消してしまう
const X = J(existsSync(D + "base-index.json") ? D + "base-index.json" : "public/data/hints/index.json"), rows = J(D + "rows.json"), known = new Set(X.companies.map((c) => c[1].normalize("NFKC")));
const B = X.buildings ?? X.items ?? X.hints; const key = (s) => s.normalize("NFKC").replace(/[((]注\d*[))]/g, "").replace(/[((]旧[^))]*[))]/g, "").replace(/[((](?:底地|準共有|区分)[^))]*[))]/g, "").replace(/[\s　・･\-‐－—–'’`.,]/g, "").replace(/ヶ|ケ/g, "ヶ").toLowerCase();
const RE2 = { "ケネディクス・レジデンシャル・ネクスト投資法人": "KDX不動産投資法人", "ケネディクス・オフィス投資法人": "KDX不動産投資法人", "プレミア投資法人": "NTT都市開発リート投資法人", "タカラレーベン不動産投資法人": "MIRARTH不動産投資法人", "日本アコモデーションファンド投資法人": "三井不動産アコモデーションファンド投資法人", "日本賃貸住宅投資法人": "大和証券リビング投資法人", "日本リテールファンド投資法人": "日本都市ファンド投資法人", "MCUBSMidCity投資法人": "日本都市ファンド投資法人", "ケネディクス商業リート投資法人": "KDX不動産投資法人", "伊藤忠アドバンス・ロジスティクス投資法人": "アドバンス・ロジスティクス投資法人", "さくら総合リート投資法人": "スターアジア不動産投資法人", "大江戸温泉リート投資法人": "日本ホテル&レジデンシャル投資法人" };
const cand = new Map(); for (const f of ["reit-official", "reit-located"]) for (const c of J(`data/ingest/portfolio/${f}.json`).candidates) if (c.osm_cid && B[c.osm_cid]) for (const k of [`${c.company}|${key(c.property_name)}`]) (cand.get(k) ?? cand.set(k, new Set()).get(k)).add(c.osm_cid);
const byN = new Map(); for (const [cid, r] of Object.entries(B)) if (r[0]) { const k = key(r[0]); if (k.length >= 4) (byN.get(k) ?? byN.set(k, []).get(k)).push(cid); }
// ちがう番地の物件が同じ棟に付いたら、どちらも使わない（同じ名前で決めた棟は残す）
const dup = new Map(), ban = (a) => a.normalize("NFKC").replace(/[一二三四五六七八九十]+/g, " ").replace(/[^0-9]+/g, " ").trim().split(" ").slice(-2).join("-");
const PL = new Map(); if (existsSync(D + "place.json")) for (const p of Object.values(J(D + "place.json"))) if (p.cid && p.lv !== "名前も一致") (dup.get(p.cid) ?? dup.set(p.cid, new Set()).get(p.cid)).add(ban(p.addr));
 if (existsSync(D + "place.json")) for (const [k, p] of Object.entries(J(D + "place.json"))) { if (p.lng == null) continue; if (p.cid && p.lv !== "名前も一致" && dup.get(p.cid).size > 1) p.cid = null; const i = k.indexOf("|"); PL.set(k.slice(0, i) + "|" + key(k.slice(i + 1)), p); }
const why = (p) => (p?.lv === "広さが合う" ? "延床面積" : p?.lv === "階数と広さが合う" ? "階数・延床面積" : "建物名");
const LAND = /底地|敷地\)|\(敷地|土地/, far = (c, p) => Math.hypot((B[c][2] - p.lng) * 91e3, (B[c][3] - p.lat) * 111e3);
const find = (corp0, name) => { const corp = RE2[corp0] ?? corp0, c1 = cand.get(`${corp}|${key(name)}`); if (c1?.size === 1) return [[...c1][0], "公式"]; const p = PL.get(`${corp0}|${key(name)}`), a = byN.get(key(name)) ?? [];
  if (p?.cid && p.lv === "名前も一致") return [p.cid, "所在地", p]; if (p) { const n = a.filter((c) => far(c, p) < 250); if (n.length === 1) return [n[0], "所在地", p]; if (a.length && !n.length && a.every((c) => far(c, p) > 3000)) a.length = 0; } else if (a.length === 1 && key(name).length >= 6) return [a[0], "名前"];
  if (p?.cid) return [p.cid, "所在地", p]; return null; };
const GC = new Map(); for (const b of Object.values(B)) for (const q of b[4] ?? []) if (q[1] === 1) { const n = X.companies[q[0]][1]; GC.set(n, (GC.get(n) ?? 0) + 1); }
const TAIL = /(?:(?:東京|大阪|秋田|川崎|長野|厚木|富山|新潟|金沢|静岡|岡山|北陸|シャーメゾン|エンジニアリング|名古屋|横浜|関東|関西|九州|福岡|札幌|北海道|東北|仙台|広島|中国|四国|高松|中部|北関東|東関東|千葉|神戸|京都|埼玉|大宮|首都圏|神奈川|西日本|東日本|沖縄|本社|国際|建築|第[一二三四]|都市|開発|住宅|特建|リテール|設計|事業)*(?:支店|支社|本店|本社|事業部|事業本部|本部|営業所|支部|部))?(?:(?:一級|1級)建築士?事務?所?|設計部|建築設計部)?$/;
const one = (s0) => { let s = s0.replace(/[((]注\d*[))]/g, "").replace(/\(株\)|㈱/g, "株式会社").replace(/\(有\)/g, "有限会社").replace(/\(現:?[^)]*\)|\(旧:?[^)]*\)|\(当時[^)]*\)/g, "").trim();
  // 会社の部署・支店・事務所の呼び名は外す（外した名前が地図にある会社のときだけ）
  const t = s.match(/^(.+?(?:株式|有限)会社)(.+)$/); if (t && !/^(?:株式|有限)会社$/.test(t[1]) && t[2].replace(TAIL, "") === "") return t[1];
  if (/^株式会社/.test(s)) for (let i = s.length - 2; i >= 6; i--) if ((GC.get(s.slice(4, i)) ?? 0) >= 2 && s.slice(i).replace(TAIL, "") === "") return s.slice(0, i);
  if (/(?:一級|1級)建築士?事務所$/.test(s)) { const q = s.replace(/^一級建築士事務所(?=.*株式会社)/, ""), m = q.match(/^(.+?株式会社)[一-龥ァ-ヶー]*(?:一級|1級)建築士?事務所$/); if (m && (GC.get(m[1].slice(0, -4)) ?? 0) >= 3) return m[1]; if (/^株式会社/.test(q)) for (let i = q.length - 7; i >= 7; i--) if ((GC.get(q.slice(4, i)) ?? 0) >= 5 && /^[一-龥ァ-ヶー]{0,10}(?:一級|1級)建築士?事務所$/.test(q.slice(i))) return q.slice(0, i); }
  for (let i = s.length; i >= 5; i--) { const a = s.slice(0, i), b = s.slice(i); if ((known.has(a) || /株式会社$/.test(a) && /一級建築士|支店|支社|本店/.test(b)) && (b === "" || TAIL.test(b) && b.replace(TAIL, "") === "")) return a; }
  return s.replace("錢高組", (GC.get("銭高組") ?? 0) > (GC.get("錢高組") ?? 0) ? "銭高組" : "錢高組"); };
// 共同企業体：略した名前（大林・清水など）は、施工の多い会社1社に決まるときだけ使う
const jv = (s) => { const t = s.replace(/^.*?(?:設計施工|施工)[::]/, "").replace(/\(.*$/, ""); const m = t.match(/^(.*?)(?:特定)?(?:建設)?(?:工事)?(?:特定)?(?:建設)?(?:工事)?(?:共同企業体?|JV)/); if (!m || /株式会社/.test(m[1])) return null; const o = m[1].split(/[・、]/).map((x) => { const c = [x, x + "建設", x + "組", x + "工務店", x + "工業", x + "コーポレーション"].filter((n) => (GC.get(n) ?? 0) >= 5).sort((a, b) => GC.get(b) - GC.get(a)); return c.length === 1 || c.length && GC.get(c[0]) >= GC.get(c[1]) * 8 ? c[0] : null; }); return o.length >= 2 && o.every(Boolean) ? o : null; };
// 区切りなしで2社が続くとき：両方とも施工の記録が多い会社なら分ける
const two = (s) => { if ((s.match(/株式会社/g) ?? []).length !== 2 || /[()]/.test(s)) return null; for (let i = 4; i < s.length - 3; i++) { const a = one(s.slice(0, i)), b = one(s.slice(i)), h = (x) => /株式会社/.test(x) && (GC.get(x.replace(/株式会社/g, "")) ?? 0) >= 3; if (h(a) && h(b) && a !== b) return [a, b]; } return null; };
const split = (s) => { s = s.replace(/(新和建設株式会社)(?=アイサワ工業)/, "$1、").replace(/(日本電建株式会社)市川支店/, "$1"); const g = jv(s.normalize("NFKC")) ?? two(s.normalize("NFKC")); if (g) return g; const p = s.replace(/^.*?(?:設計施工|施工|設計|監理)[::]/, "").split(/[、,\/]|・(?=株式会社|有限会社|\(株\)|[^・]*株式会社)|(?<=株式会社[^株]{2,14})及び/).map((x) => x.trim()).filter(Boolean); return p; };
const ok = (c) => /株式会社|有限会社|合同会社|合資会社|公社|公団|機構|研究所|事務所|設計室|アトリエ|組合/.test(c) && (c.match(/株式会社|有限会社/g) ?? []).length <= 1 && c.length >= 5 && c.length <= 32 && !/[()（）]|[0-9]{3}|^(?:組|支店|本店|工業|建設株|社|・)|(?:支店|本店|[)）]).*(?:株式|有限)会社|共同企業|共同体|増築|新築|棟|時[:：]|^(?:[計築造]|会社|シー株|建設|一級建築士事務所.*株式会社)|一級建?築?$|支店.|・$|[<>]|他$|及び|^工房|^所|建築士$|該当|不明|JV|^(?:株式会社|有限会社)$|[((][^))]*$|^[^((]*[))]/.test(c);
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
