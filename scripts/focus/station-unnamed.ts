/**
 * 名前のない駅舎（地図の種類が train_station の建物）に鉄道会社を付ける（2027-01-03・通信なし。docs/効率的な調べ方.md 2.72）
 *   npx tsx scripts/focus/station-unnamed.ts [--write] → data/focus/tenants/station-unnamed.json
 * 国土数値情報の駅（N02・CC BY 4.0）から80m以内にあり、400m以内の鉄道会社が1社だけのもの
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fastNear } from "../lib/fastNear";
const J = (f: string) => JSON.parse(readFileSync(f, "utf8")), OUT = "data/focus/tenants/station-unnamed.json";
const X = J(process.env.BASE ?? "public/data/hints/index.json") as { companies: [string, string][]; buildings: Record<string, [string, string, number, number, number[][]]> }, H = X.buildings, OLD = existsSync(OUT) ? J(OUT) : {};
const GP = new Set(JSON.stringify(J("data/curated/building-groups.json").groups).match(/(?:way|relation)\/\d+/g));
const F = (s: string) => s.normalize("NFKC").replace(/株式会社|有限会社|[\s・]/g, "").replace(/^新京成電鉄$/, "京成電鉄");
const S = (J("../re-corp-map-work/ksj/n02/UTF-8/N02-23_Station.geojson").features as { properties: Record<string, string>; geometry: { coordinates: [number, number][] } }[]).filter((f) => f.properties.N02_004 !== "スカイレールサービス").map((f, i) => { const c = f.geometry.coordinates, [lng, lat] = c[Math.floor(c.length / 2)]; return { i, lng, lat, n: f.properties.N02_005, co: f.properties.N02_004 }; });
const full = new Map<string, string>(); for (const [, n] of X.companies) if (!full.has(F(n)) || /株式会社/.test(n)) full.set(F(n), n);
const only = S.map((s) => new Set(S.filter((t) => Math.abs(t.lat - s.lat) < 0.004 && Math.hypot((t.lng - s.lng) * 91000, (t.lat - s.lat) * 111000) < 400).map((t) => F(t.co))).size === 1);
const R = await fastNear("../re-corp-map-work/out/japan-buildings.pmtiles", S, 80);
const out: Record<string, unknown> = {}; let ok = 0, all = 0, named = 0, multi = 0; const bad: string[] = [], seen = new Set<string>();
for (const s of S) for (const b of R.get(s.i) ?? []) {
  const [cid, name, , , , area] = b; if (b[7] !== "train_station" || seen.has(cid) || GP.has(cid)) continue; seen.add(cid);
  if (!only[s.i]) { multi++; continue; }
  const co = full.get(F(s.co)) ?? s.co, r = (H[cid]?.[4] ?? []).filter((z) => [3, 4, 7].includes(z[1]));
  if (H[cid]?.[4]?.length && !OLD[cid]) { if (r.length) { all++; if (r.some((z) => F(X.companies[z[0]][1]).includes(F(s.co)))) ok++; else bad.push(`${name ?? cid}：${co}≠${X.companies[r[0][0]][1]}`); } continue; }
  if (area < 30) continue; if (name) named++;
  out[cid] = { name: name ?? "", lng: s.lng, lat: s.lat, checked_at: "2027-01-03", relations: [{ role: "operator", company: co, source_url: "https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2023.html", note: `鉄道会社：地図で「駅の建物」とされ、国土数値情報（鉄道）の${s.n}駅から80m以内にある位置からの推定・未確認` }] };
}
console.log("駅の建物", seen.size, "答え合わせ", ok, "/", all, bad.slice(0, 20).join("｜")); console.log("付ける棟", Object.keys(out).length, "名前あり", named, "会社が複数", multi);
if (process.argv.includes("--write")) { for (const [c, v] of Object.entries(OLD)) out[c] ??= v; writeFileSync(OUT, "{\n" + Object.entries(out).map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n") + "\n}\n"); }
