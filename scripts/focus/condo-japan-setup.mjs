/**
 * マンション照合を関東の外（40道府県）へ広げるための下準備（2026-11-20 ユーザー指示「全国規模で流す」）
 *   node scripts/focus/condo-japan-setup.mjs
 * 作るもの:
 *  - data/focus/muni-codes-japan.json：関東1都6県を除く市区町村コード（国土地理院 muni.js から。政令市は区ごと）
 *  - data/focus/boundaries/<県キー>.geojson：県の行政界（OSM、Nominatim 経由。1.1秒間隔、すでにあるものは取り直さない）
 *  - data/focus/prefs-japan.json：県キー・県名・中心・半径（area-gaps.ts と ops/run.mjs が読む）
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const UA = "re-corp-map-research/0.1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = new Date().toISOString().slice(0, 10);

export const PREFS = {
  北海道: "hokkaido", 青森県: "aomori", 岩手県: "iwate", 宮城県: "miyagi", 秋田県: "akita", 山形県: "yamagata", 福島県: "fukushima",
  新潟県: "niigata", 富山県: "toyama", 石川県: "ishikawa", 福井県: "fukui", 山梨県: "yamanashi", 長野県: "nagano", 岐阜県: "gifu",
  静岡県: "shizuoka", 愛知県: "aichi", 三重県: "mie", 滋賀県: "shiga", 京都府: "kyoto", 大阪府: "osaka", 兵庫県: "hyogo", 奈良県: "nara",
  和歌山県: "wakayama", 鳥取県: "tottori", 島根県: "shimane", 岡山県: "okayama", 広島県: "hiroshima", 山口県: "yamaguchi", 徳島県: "tokushima",
  香川県: "kagawa", 愛媛県: "ehime", 高知県: "kochi", 福岡県: "fukuoka", 佐賀県: "saga", 長崎県: "nagasaki-pref", 熊本県: "kumamoto",
  大分県: "oita", 宮崎県: "miyazaki", 鹿児島県: "kagoshima", 沖縄県: "okinawa",
};

// 1. 市区町村コード
const muni = await (await fetch("https://maps.gsi.go.jp/js/muni.js", { headers: { "User-Agent": UA } })).text();
const all = [...muni.matchAll(/'(\d+),([^,]+),(\d+),([^']+)'/g)].map((m) => ({ pref: m[2], code: m[3].padStart(5, "0"), name: m[4] }));
const codes = {};
for (const e of all) {
  if (!PREFS[e.pref]) continue;
  // 政令市は区ごと（市全体のコードは、区があれば外す）
  if (!e.name.includes("　") && all.some((x) => x.pref === e.pref && x.name.startsWith(e.name + "　"))) continue;
  codes[e.pref + e.name.replace(/　/g, "")] = e.code;
}
writeFileSync(
  join(ROOT, "data/focus/muni-codes-japan.json"),
  JSON.stringify({ about: `関東1都6県を除く40道府県の市区町村コード。国土地理院 muni.js（https://maps.gsi.go.jp/js/muni.js、${today}取得）から作成。政令市は区ごと`, codes }, null, 1) + "\n",
);
console.log("市区町村", Object.keys(codes).length);

// 2. 行政界と中心・半径
const meta = {};
for (const [pref, key] of Object.entries(PREFS)) {
  const f = join(ROOT, `data/focus/boundaries/${key}.geojson`);
  if (!existsSync(f)) {
    await sleep(1100);
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(pref)}&countrycodes=jp&format=json&polygon_geojson=1&polygon_threshold=0.003&limit=5`;
    const res = await (await fetch(url, { headers: { "User-Agent": UA } })).json();
    const hit = res.find((r) => r.osm_type === "relation" && r.addresstype === "province") ?? res.find((r) => r.osm_type === "relation" && /Polygon/.test(r.geojson?.type));
    if (!hit) { console.error("境界なし", pref); continue; }
    const round = (c) => (typeof c[0] === "number" ? [+c[0].toFixed(6), +c[1].toFixed(6)] : c.map(round));
    writeFileSync(f, JSON.stringify({ type: "Feature", properties: { name: pref, source: `OpenStreetMap relation ${hit.osm_id}（Nominatim経由、${today}取得）、ODbL` }, geometry: { type: hit.geojson.type, coordinates: round(hit.geojson.coordinates) } }));
  }
  const g = JSON.parse(readFileSync(f, "utf8")).geometry;
  const pts = (g.type === "Polygon" ? [g.coordinates] : g.coordinates).flat(2);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const cy = (y0 + y1) / 2;
  const r = Math.hypot(((x1 - x0) / 2) * 111 * Math.cos((cy * Math.PI) / 180), ((y1 - y0) / 2) * 111);
  meta[key] = { pref, center: [+((x0 + x1) / 2).toFixed(2), +cy.toFixed(2)], radiusKm: Math.ceil(r) };
  console.log(pref, key, meta[key].radiusKm + "km");
}
writeFileSync(join(ROOT, "data/focus/prefs-japan.json"), JSON.stringify({ about: "関東の外の40道府県（マンション照合用）。condo-japan-setup.mjs が作る", prefs: meta }, null, 1) + "\n");
