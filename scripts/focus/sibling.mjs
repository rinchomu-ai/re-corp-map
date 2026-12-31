// 同じ敷地の別の棟（「○○ 1号棟」と「○○ 2号棟」）から、会社の関係を引きつぐ（2027-01-01）→ data/focus/tenants/name-sibling.json
//   node scripts/focus/sibling.mjs
// 棟の番号を外した名前が同じ・250m以内・会社情報のある棟どうしで会社が一致する役割だけ。入居（テナント）は引きつがない
import { readFileSync as R, writeFileSync as W, readdirSync } from "node:fs";
const J = (f) => JSON.parse(R(f, "utf8")), D = "../re-corp-map-work/opendata/", T = "data/focus/tenants/name-sibling.json";
const H = J("public/data/hints/index.json"); let old = {}; try { old = J(T); } catch {}
const S = /[\s\-第(（]*(?:[a-zA-Z]|\d{1,3}|[一二三四五六七八九十]{1,3}|[IVX]{1,4}|東|西|南|北|中央|本|新|別)?(?:番|号)?(?:棟|号館|号棟|番館|館|号)[)）]?$|[\s\-]+(?:[a-zA-Z]|\d{1,2})$/;
const base = (n) => { const s = n.normalize("NFKC").trim(); const b = s.replace(S, "").trim(); return b !== s && b.replace(/\s/g, "").length >= 4 ? b.replace(/[\s・]/g, "").toLowerCase() : null; };
const plain = (n) => n.normalize("NFKC").replace(/[\s・]/g, "").toLowerCase();
const GEN = /^(?:県営住宅|市営住宅|町営住宅|都営住宅|公営住宅|コーポ|マンション|アパート|団地|管理棟|体育館|事務所|倉庫|工場|校舎|病棟|教室|特別教室|普通教室|北校舎|南校舎|本校舎|住宅|社宅|宿舎|職員宿舎|ビニールハウス|グリーンハウス)$/;
const role = H.roles, isT = (r) => /入居|テナント|tenant/.test(role[r].join());
const g = new Map(); const put = (k, x) => (g.get(k) ?? g.set(k, []).get(k)).push(x);
for (const [c, v] of Object.entries(H.buildings)) { if (v[2] == null || !v[0]) continue; const mine = !!old[c]; const x = { c, n: v[0], x: v[2], y: v[3], rel: mine ? null : v[4].filter((r) => !isT(r[1])).map((r) => [role[r[1]][0], H.companies[r[0]][1], role[r[1]][1]]) }; const b = base(v[0]); if (b) put(b, x); put(plain(v[0]), { ...x, whole: true }); }
for (const i of [1, 2, 3]) for (const [c, v] of Object.entries(J(`${D}nr${i}.json`))) if (!H.buildings[c]) { const b = base(v[0]); if (b) put(b, { c, n: v[0], x: v[2], y: v[3], rel: null }); }
const d = (a, b) => Math.hypot((a.x - b.x) * 91000, (a.y - b.y) * 111000);
const ROLE = { 所有者: "owner", 運営者: "operator", 設置者: "operator", "開発・建築主": "developer", 管理会社: "property_manager", 施工: "general_contractor", 設計者: "designer" };
const out = {}, by = {}, ex = []; let ok = 0, ng = 0; const bad = [];
const inherit = (sibs) => { const m = new Map(); for (const s of sibs) for (const [, co, l] of s.rel) { const k = l + "|" + co; m.set(k, (m.get(k) ?? 0) + 1); } const res = []; for (const l of new Set([...m.keys()].map((k) => k.split("|")[0]))) { const cs = [...m].filter(([k]) => k.startsWith(l + "|")); const have = sibs.filter((s) => s.rel.some((r) => r[2] === l)).length; const full = cs.filter(([, n]) => n === have); if (full.length && full.length <= 4) res.push(...full.map(([k]) => [l, k.split("|")[1]])); } return res; };
for (const [k, xs] of g) { if (GEN.test(k)) continue; const kn = xs.filter((x) => x.rel?.length);
  for (const t of xs) { if (t.whole) continue; const sibs = kn.filter((s) => s.c !== t.c && d(s, t) < 250); if (!sibs.length) continue; const r = inherit(sibs).filter(([l]) => ROLE[l]);
    if (t.rel?.length) { for (const [l, co] of r) { const same = t.rel.filter((z) => z[2] === l); if (!same.length) continue; if (same.some((z) => z[1] === co)) ok++; else { ng++; if (bad.length < 400) bad.push(`${t.n}｜${l}:${co}｜実際:${same.map((z) => z[1]).join("・")}`); } } continue; }
    if (t.rel || !r.length || out[t.c]) continue; const s = sibs.sort((a, b) => d(a, t) - d(b, t))[0]; const near = sibs.map((z) => z.c);
    out[t.c] = { name: t.n, lng: t.x, lat: t.y, checked_at: "2027-01-01", relations: r.map(([l, co]) => ({ role: ROLE[l], company: co, source_url: "", near, note: `${l === "設置者" ? "設置者：" : ""}同じ敷地の「${s.n}」の${l}から推定・未確認` })) }; for (const [l] of r) by[l] = (by[l] ?? 0) + 1; ex.push(`${t.n}←${s.n}｜${r.map((z) => z.join(":")).join("・")}`); } }
// 元の棟の本当の出典を引きつぐ（出典のない関係は落とす）
const need = new Set(Object.values(out).flatMap((v) => v.relations.flatMap((r) => r.near))), ref = new Map();
for (const f of readdirSync("public/data/hints/r")) for (const [c, b] of Object.entries(J("public/data/hints/r/" + f).buildings)) if (need.has(c)) for (const i of b.items) { const u = (i.reference_urls ?? []).find((x) => /^https?:/.test(x)); if (u) ref.set(c + "|" + i.company, u); }
for (const c of Object.keys(out)) { out[c].relations = out[c].relations.map(({ near, ...r }) => ({ ...r, source_url: near.map((n) => ref.get(n + "|" + r.company)).find(Boolean) ?? "" })).filter((r) => r.source_url); if (!out[c].relations.length) delete out[c]; }
W(T, "{\n" + Object.entries(out).map(([c, v]) => JSON.stringify(c) + ":" + JSON.stringify(v)).join(",\n") + "\n}\n");
console.log("役割", H.roles.map((r) => r[1]).join("/")); console.log("建物", Object.keys(out).length, by, "答え合わせ", ok, ng, (ok / (ok + ng)).toFixed(3)); console.log(ex.filter((_, i) => i % Math.ceil(ex.length / 26) === 0).join("\n")); console.log("--違い\n" + bad.filter((_, i) => i % Math.ceil(bad.length / 14) === 0).join("\n"));
