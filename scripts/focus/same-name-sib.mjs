// 同じ名前の隣の棟（200m以内）にある施工・設計・開発・管理の会社を、まだ無い棟にも付ける（2027-01-03。docs/効率的な調べ方.md 2.81）。通信なし・約20秒
//   マンション・オフィス・ホテル・物流施設だけ。同じ名前の棟どうしで会社が食い違うもの・番号が違うオフィス（〇〇ビル5号館と9号館）は使わない
//   自分が前に付けたものを元にしないよう、作り直すときは先に same-name-sib.json を空（{}）にして publish.ts を動かす
import { readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
const OUT = "data/focus/tenants/same-name-sib.json", I = JSON.parse(readFileSync("public/data/hints/index.json", "utf8")), H = I.buildings, N = I.companies;
const base = (s) => s.normalize("NFKC").toLowerCase().replace(/[（(]敷地内の棟[)）]/g, ""), sq = (s) => s.replace(/[\s・･.,、\-‐－―ー'’&「」()]/g, "");
const TAIL = /\s*(?:第?\d{1,2}|[a-z]|[一二三四五六七八九十]|東|西|南|北|中|中央)\s*(?:号館|号棟|番館|棟)$/;
const KIND = /マンション|レジデンス|ハイツ|コーポ|ハイム|シティ|タワー|パーク|プラウド|ブリリア|ライオンズ|グラン|コート|ヒルズ|ガーデン|テラス|メゾン|ハウス|ローレル|サンクタス|ジオ|ワコーレ|サーパス|アルファ|ビル|ホテル|団地|ロジ|DPL|プロロジス/i;
const NG = /学校|大学|病院|幼稚園|保育|公園|駅$|工場|ショッピング|ハウステンボス|サンシティー?柏|帝国ホテル|ガーデンアウトレット|ディズニー/;
// 仲介・ポータルサイトを出典に持つ関係は広げない（出典に使わない決まり）
const PORTAL = /t23m-navi|nomu\.com|mansion|suumo|homes\.co|goo\.ne|rehouse|livable|mec-h|tatemono-office|officee|at-office|chintai|office(?:-|navi|bank|search)|athome|e-mansion|stepon|sumai|realestate|estate-?navi|mitsui-chintai|lifull|yahoo|hotpepper|tabelog/i;
const ROLE = { 0: "designer", 1: "general_contractor", 2: "developer", 6: "property_manager" }, JA = { 0: "設計", 1: "施工", 2: "開発", 6: "管理" }, G = new Map();
for (const [c, r] of Object.entries(H)) { if (!r[0] || c.startsWith("pt:") || /が入る建物/.test(r[0]) || !KIND.test(r[0]) || NG.test(r[0])) continue; const k = sq(base(r[0]).replace(TAIL, "")); if (k.length < 5) continue; const g = `${k}|${Math.round(r[2] * 50)}_${Math.round(r[3] * 50)}`; (G.get(g) ?? G.set(g, []).get(g)).push(c); }
const pick = [], out = {}, cnt = {}; for (const cs of G.values()) { if (cs.length < 2 || cs.length > 40) continue; for (const role of [0, 1, 2, 6]) { const of = (c) => H[c][4].filter((r) => r[1] === role), src = cs.filter((c) => of(c).length); if (!src.length || src.length === cs.length) continue;
  if (new Set(src.map((s) => of(s).map((r) => r[0]).sort().join())).size > 1) continue;
  for (const c of cs) { if (src.includes(c)) continue; let b = null, d = 200; for (const s of src) { const e = Math.hypot((H[s][2] - H[c][2]) * 91000, (H[s][3] - H[c][3]) * 111000); if (e < d) { d = e; b = s; } } if (!b) continue;
    const office = /ビル|ホテル/.test(H[c][0]), same = sq(base(H[c][0])) === sq(base(H[b][0])); if (office && !same) continue;
    pick.push([c, b, role, Math.round(d)]); } } }
const need = new Map(pick.map((p) => [p[1], null])); for (const f of readdirSync("public/data/hd")) { const o = JSON.parse(readFileSync("public/data/hd/" + f, "utf8")); for (const c of need.keys()) if (o[c]) need.set(c, o[c]); }
for (const [c, b, role, d] of pick) for (const r of H[b][4].filter((x) => x[1] === role)) { const co = N[r[0]][1], it = need.get(b)?.items.find((x) => x.company === co && x.reference_urls?.some((u) => !PORTAL.test(u)) && (x.role === ROLE[role] || x.role_label?.includes(JA[role]))); if (!it) { cnt.出典なし = (cnt.出典なし ?? 0) + 1; continue; } (out[c] ??= { name: H[c][0], lng: H[c][2], lat: H[c][3], checked_at: "2027-01-03", relations: [] }).relations.push({ role: ROLE[role], company: co, source_url: it.reference_urls.find((u) => !PORTAL.test(u)), note: `${d}m隣の同じ名前の棟「${H[b][0]}」の${JA[role]}会社からの推定・未確認` }); cnt[JA[role]] = (cnt[JA[role]] ?? 0) + 1; }
console.log(Object.keys(out).length, "棟", cnt); writeFileSync(OUT + ".tmp", "{\n" + Object.entries(out).map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n") + "\n}\n"); renameSync(OUT + ".tmp", OUT);
