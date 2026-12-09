/**
 * 関東（東京23区以外）・中国四国の高さ50m以上（高さ不明は15階以上）で、施工・開発・所有・設計のどれかが未確認の建物を一覧にする
 *   node scripts/focus/tall-kanto-chushi-gaps.mjs
 * 入力: public/data/plateau/c*.json（PLATEAU高さ）、hints/index.json、research.json、../re-corp-map-work/out/{osm-name-index,unnamed-tall}.json
 * 出力: data/focus/pending/tall-kanto-chushi-gaps.json（高い順）
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = join(import.meta.dirname, "..", "..");
const J = (p) => JSON.parse(readFileSync(p, "utf8"));
const pref = (code) => +code.slice(1, 3);
const inScope = (p, code) => (p >= 8 && p <= 14 && !(p === 13 && +code.slice(1, 6) >= 13101 && +code.slice(1, 6) <= 13123)) || (p >= 31 && p <= 39);
const heights = new Map(), city = new Map();
const PL = join(ROOT, "public/data/plateau");
for (const f of readdirSync(PL)) {
  const m = f.match(/^(c\d{5})-.*\.json$/);
  if (!m || !inScope(pref(m[1]), m[1])) continue;
  for (const [cid, h] of (H => (Array.isArray(H) ? H : Object.entries(H)))(J(join(PL, f)).heights)) if (h >= 50) { heights.set(cid, h); city.set(cid, m[1]); }
}
console.log("高さ50m以上(PLATEAU)", heights.size);
const names = new Map();
for (const [n, l] of Object.entries(J(join(ROOT, "../re-corp-map-work/out/osm-name-index.json")))) for (const x of l) names.set(x.cid, { n, lng: x.lng, lat: x.lat });
const hints = J(join(ROOT, "public/data/hints/index.json"));
const roleName = hints.roles.map((r) => r[0]);
const rs = J(join(ROOT, "data/focus/research.json")).buildings;
const rows = new Map();
for (const [cid, h] of heights) rows.set(cid, { cid, height: h, levels: null, city: city.get(cid) });
// 高さ不明の15階以上（名前なしの高層一覧）
for (const [cid, lng, lat, h, lv] of J(join(ROOT, "../re-corp-map-work/out/unnamed-tall.json"))) {
  const ok = (lng > 138.4 && lng < 140.9 && lat > 35.0 && lat < 37.2 && !(lng > 139.55 && lng < 139.92 && lat > 35.52 && lat < 35.82)) || (lng > 130.8 && lng < 134.8 && lat > 32.7 && lat < 35.6 && !(lng < 131.1 && lat > 33.7));
  if (!ok) continue;
  if ((h ?? 0) >= 50 || (h == null && (lv ?? 0) >= 15)) { const r = rows.get(cid) ?? rows.set(cid, { cid, height: h, levels: null, city: null }).get(cid); r.levels = lv; r.lng = lng; r.lat = lat; }
}
const out = [];
for (const r of rows.values()) {
  const have = new Set();
  const hb = hints.buildings[r.cid];
  const nm = names.get(r.cid);
  const name = rs[r.cid]?.name ?? hb?.[0] ?? nm?.n ?? null;
  if (hb) for (const it of hb[4]) have.add(roleName[it[1]]);
  const x = rs[r.cid];
  if (x) for (const y of x.relations) have.add(y.role);
  const lng = r.lng ?? hb?.[2] ?? nm?.lng, lat = r.lat ?? hb?.[3] ?? nm?.lat;
  const missing = ["general_contractor", "developer", "owner", "designer"].filter((k) => !have.has(k) && !(x?.unknown ?? []).includes("__none"));
  if (!missing.some((k) => k === "general_contractor" || k === "developer")) continue;
  out.push({ cid: r.cid, name, height: r.height, levels: r.levels, city: r.city, lng, lat, missing, have: [...have], researched: !!x, unknown: x?.unknown ?? [] });
}
out.sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
writeFileSync(join(ROOT, "data/focus/pending/tall-kanto-chushi-gaps.json"), JSON.stringify({ about: "関東（東京23区以外）・中国四国の高さ50m以上の施工・開発が未確認の建物", buildings: out }, null, 1));
const c = (f) => out.filter(f).length;
console.log({ 件数: out.length, 名前あり: c((b) => b.name), 調査済み未確認: c((b) => b.researched) });
