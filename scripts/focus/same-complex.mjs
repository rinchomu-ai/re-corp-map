// 同じ建物群の別の棟（名前から棟番号を除いた部分が同じで、近い）に、分かっている施工・開発・所有・管理の会社を引き継ぐ（2027-01-02・通信なし）
//   node scripts/focus/same-complex.mjs [--write] → data/focus/tenants/same-complex.json。答え合わせは、両方とも別々に会社が分かっている組で行う
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
const J = (f) => JSON.parse(readFileSync(f, "utf8")), X = J(process.env.BASE ?? "public/data/hints/index.json"), H = X.buildings, OUT = "data/focus/tenants/same-complex.json", POS = {};
for (const i of [0, 1, 2]) try { Object.assign(POS, J(`../re-corp-map-work/pp/cidpos-${i}.json`)); } catch {}
const ROLE = { 0: ["designer", "設計"], 1: ["general_contractor", "施工"], 2: ["developer", "開発"], 3: ["owner", "所有"], 6: ["property_manager", "管理"] };
const num = "(?:[0-9]{1,3}|[A-Z]|[一二三四五六七八九十]{1,2}|[壱弐参]|[東西南北中]|[IVX]{1,4})";
const stem = (s) => { let t = String(s ?? "").normalize("NFKC").replace(/\(敷地内の棟\)|（敷地内の棟）/g, "").replace(/[\s・･]/g, ""); const o = t; t = t.replace(new RegExp(`(?:第?${num}(?:-${num})?(?:号棟|号館|番館|番街|棟|館|号))+$`), "").replace(/(?:タワー|レジデンス)?(?:イースト|ウエスト|ウェスト|サウス|ノース|センター|EAST|WEST|NORTH|SOUTH)(?:棟|館|タワー)?$/i, ""); return [t, o]; };
const GEN = /^(?:.{0,4}|.*(?:小学校|中学校|高等学校|高校|大学|病院|工場|団地|住宅|倉庫|郵便局|交番|庁舎|市役所|保育園|幼稚園|社宅|寮|公民館|センター|体育館|店))$/;
const B = []; const add = (c, n, lng, lat, rel) => { const [t, o] = stem(n); if (GEN.test(t) || !lng || /敷地内の棟|大学|キャンパス|公園|旧|洋館|記念|美術館|博物館|図書館|城|タワー$|スカイツリー|駅$|空港/.test(String(n).replace(/(?:.*(?:レジデンス|マンション|ハウス|プラウド|シティ|パーク).*)タワー$/, ""))) return; B.push({ c, n: String(n), t, o, lng, lat, rel }); };
for (const c in H) { const h = H[c]; if (h[0]) add(c, h[0], h[2], h[3], h[4].filter((z) => ROLE[z[1]] && !z[2])); }
for (const f of readdirSync("public/data/names/r")) for (const [c, v] of Object.entries(J("public/data/names/r/" + f))) if (!H[c] && POS[c] && String(v[0][1]).startsWith("name:")) add(c, v[0][0], POS[c][0], POS[c][1], []);
const G = new Map(); for (const b of B) (G.get(b.t) ?? G.set(b.t, []).get(b.t)).push(b);
const d = (a, b) => Math.hypot((a.lng - b.lng) * 91000, (a.lat - b.lat) * 111000), K = (i) => X.companies[i][1].normalize("NFKC").replace(/株式会社|[\s・]/g, "");
const GP = new Set(JSON.stringify(J("data/curated/building-groups.json").groups).match(/(?:way|relation)\/\d+/g)); // まとめ表の棟は、自分の情報が付くとまとめからの共有が止まるので足さない
const st = {}, add2 = {}, bad = {}, out = {}; for (const r in ROLE) { st[r] = [0, 0]; add2[r] = 0; bad[r] = []; }
for (const g of G.values()) { if (g.length < 2 || g.length > 60) continue;
  for (const a of g) for (const r of Object.keys(ROLE)) { const mine = a.rel.filter((z) => z[1] == r), ns = g.filter((b) => b !== a && d(a, b) < 200).map((b) => [b, b.rel.filter((z) => z[1] == r && !z[4])]).filter((x) => x[1].length); if (!ns.length) continue;
    const sets = new Set(ns.map((x) => x[1].map((z) => K(z[0])).sort().join("|"))); if (sets.size !== 1) continue; const src = ns[0]; if (src[1].length > 2) continue; const same = src[0].o === a.o; // 近くの棟どうしで食い違うときは使わない
    if (mine.length) { if (mine.some((z) => z[4])) continue; st[r][1]++; const ok = mine.some((z) => src[1].some((y) => K(y[0]) === K(z[0]))); const q = (st[r + (same ? "同名" : "番号違い")] ??= [0, 0]); q[1]++; if (ok) { st[r][0]++; q[0]++; } else if (!same && bad[r].length < 8) bad[r].push(a.n + "/" + src[0].n + "：" + K(mine[0][0]) + "≠" + K(src[1][0][0])); continue; }
    if (GP.has(a.c) || !H[a.c]?.[0]) continue; /* 推定の名前の棟には付けない（近くに同じ名前の棟があるなら、名前の推定が隣へずれている疑いが強い） */ if (!same && r != 3 && r != 6) continue; /* 番号違いの棟は、設計84%・施工87%・開発89%なので使わない */ if (src[1].some((z) => /郵政省|国有鉄道/.test(X.companies[z[0]][1]) || (r == 3 && /[都道府県市区町村]$/.test(X.companies[z[0]][1]) && !/営|庁|ホール/.test(a.n))) || /JR博多シティ|ゲートシティ/.test(a.n)) continue;
    add2[r]++; const e = (out[a.c] ??= { name: "", lng: a.lng, lat: a.lat, checked_at: "2027-01-02", relations: [] }); for (const z of src[1]) e.relations.push({ role: ROLE[r][0], company: X.companies[z[0]][1], source_url: "https://www.openstreetmap.org/" + src[0].c, note: `${ROLE[r][1]}：近く（200m以内）の同じ名前の棟「${src[0].n}」からの推定・未確認` }); } }
console.log("役割ごと（合った/比べた）", Object.fromEntries(Object.entries(st).map(([r, v]) => [ROLE[r[0]][1] + r.slice(1), v.join("/")])), "足せる", Object.fromEntries(Object.entries(add2).map(([r, v]) => [ROLE[r][1], v])), "棟", Object.keys(out).length, "うち会社の情報がなかった棟", Object.keys(out).filter((c) => !H[c]).length);
for (const r in bad) if (bad[r].length) console.log("食い違い", ROLE[r][1], bad[r].join(" ｜ ")); const O = Object.entries(out); for (let i = 0; i < 24; i++) { const e = O[Math.floor((i * O.length) / 24)]; if (e) { const b = B.find((x) => x.c === e[0]); console.log(b.n, "←", e[1].relations.map((z) => z.note.slice(0, 2) + z.company + z.note.match(/「(.+?)」/)[1]).join(" / ")); } }
if (process.argv.includes("--write")) writeFileSync(OUT, "{\n" + O.map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n") + "\n}\n");
