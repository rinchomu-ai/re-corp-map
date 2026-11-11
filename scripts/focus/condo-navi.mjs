/**
 * 重点エリアの建物を、マンション情報サイト（t23m-navi.jp）の町別一覧と照合し、分譲会社・施工会社・管理会社の「候補」を作る
 *   node scripts/focus/condo-navi.mjs <area> [最小階数=5] [都道府県市区町村=静岡県沼津市]
 *
 * 手順（0.3秒間隔。robots.txt で許可された /list/ と /indexes/d/ だけを読む）
 *  1. 対象の建物（area の行、最小階数以上）の位置から、国土地理院の逆ジオコーダで町名を得る
 *  2. 町ごとの一覧ページから物件（名前・住所・リンク）を集める
 *  3. 物件ページの物件概要から 階数・旧分譲主・施工会社・管理会社 を読む
 *  4. 物件の住所を国土地理院の住所検索で座標にし、近く（70m以内）で階数が合う（±1）建物、または名前が一致する建物に対応づける
 * 出力: 一時ファイル（標準出力に TSV）。人（Claude）が確認してから data/focus/research.json に記録する。自動では記録しない
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

const [area, minLArg, cityArg] = process.argv.slice(2);
const minL = Number(minLArg ?? 5);
const city = cityArg ?? "静岡県沼津市";
const ROOT = join(import.meta.dirname, "..", "..");
const UA = "re-corp-map-research/0.1";
const CACHE = join(process.env.TEMP ?? "/tmp", "condo-navi-cache");
mkdirSync(CACHE, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, wait = 300) {
  // 長いURL（日本語の住所を含む住所検索）は先頭180字で切ると別の住所と衝突するため、ハッシュで名前を付ける
  const enc = encodeURIComponent(url);
  const f = join(CACHE, enc.length <= 180 ? enc : "h_" + createHash("sha1").update(url).digest("hex"));
  if (existsSync(f)) return readFileSync(f, "utf8");
  await sleep(wait);
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  const t = res.ok ? await res.text() : "";
  writeFileSync(f, t);
  return t;
}
const kan = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const norm = (s) => (s ?? "").normalize("NFKC").replace(/[\s・･\-ー－]/g, "").toLowerCase();
const dist = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) * 111000;

const rows = JSON.parse(readFileSync(join(ROOT, `data/focus/${area}.json`), "utf8")).rows.filter((r) => (r.levels ?? 0) >= minL);

// 1. 町名
const towns = new Set();
for (const r of rows) {
  const j = JSON.parse((await get(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${r.lat}&lon=${r.lng}`, 300)) || "{}");
  const t = j.results?.lv01Nm;
  if (t) towns.add(t.replace(/[一二三四五六七八九十]+丁目$/, ""));
}
console.error("町", [...towns].join(" "));

// 2. 一覧
const items = new Map();
for (const t of towns) {
  for (let p = 1; p <= 10; p++) {
    const html = await get(`https://t23m-navi.jp/list/${encodeURIComponent(city + t)}${p > 1 ? `?page=${p}` : ""}`);
    const re = /<h4 class="apartment-name"><a href="\/indexes\/d\/(\d+)">([^<]+)<\/a>[\s\S]*?<p class="apartment-address">([^<]+)<\/p>/g;
    let m, n = 0;
    while ((m = re.exec(html))) { n++; items.set(m[1], { id: m[1], name: m[2].trim(), addr: m[3].trim() }); }
    if (n < 30 || !html.includes(`page=${p + 1}`)) break;
  }
}
console.error("物件", items.size);

// 3, 4
const out = [];
for (const it of items.values()) {
  const html = await get(`https://t23m-navi.jp/indexes/d/${it.id}`);
  const s = html.replace(/<[^>]+>/g, "|").replace(/\s+/g, " ").replace(/\|( ?\|)+/g, "|");
  const o = s.slice(s.indexOf("物件概要|マンション名"));
  const field = (k) => (o.match(new RegExp(`\\|${k}\\|\\s*([^|]+)`)) ?? [])[1]?.trim() ?? "";
  const floors = Number((field("階数").match(/(\d+)階/) ?? [])[1] ?? 0);
  const seller = field("旧分譲主"), gc = field("施工会社"), manager = field("管理会社"), built = field("築年数");
  const g = JSON.parse((await get(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(it.addr)}`, 300)) || "[]")[0];
  const pt = g?.geometry?.coordinates;
  let best = null;
  for (const r of rows) {
    const d = pt ? dist(pt, [r.lng, r.lat]) : 1e9;
    const nameHit = r.name && (norm(r.name) === norm(it.name) || (norm(r.name).length >= 4 && norm(it.name).includes(norm(r.name))));
    const floorHit = floors && r.levels && Math.abs(r.levels - floors) <= 1;
    const score = nameHit && d < 400 ? 0 : floorHit && d < 70 ? d : null;
    if (score !== null && (!best || score < best.score)) best = { r, d, score, how: nameHit ? "名前" : "位置・階数" };
  }
  if (!best) continue;
  const url = "https://t23m-navi.jp/indexes/d/" + it.id;
  out.push([best.r.cid, best.r.name ?? "", best.r.levels, it.name, it.addr, floors, built, seller, gc, manager, best.how, Math.round(best.d), url].join("\t"));
}
console.log(["cid", "地図の名前", "地図の階", "物件名", "住所", "階数", "築", "旧分譲主", "施工会社", "管理会社", "対応", "距離m", "url"].join("\t"));
console.log(out.join("\n"));
