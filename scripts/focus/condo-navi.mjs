/**
 * 重点エリアの建物を、マンション情報サイト（t23m-navi.jp）の町別一覧と照合し、分譲会社・施工会社・管理会社の「候補」を作る
 *   node scripts/focus/condo-navi.mjs <area> [最小階数=5] [都道府県市区町村=静岡県沼津市]
 *
 * 手順（0.1秒間隔。2026-11-15 ユーザー指定で0.3秒から変更。robots.txt で許可された /list/ と /indexes/d/ だけを読む）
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
const STATUS = join(process.env.TEMP ?? "/tmp", "condo-navi-status-" + encodeURIComponent(city) + ".json");
const writeStatus = (data) => writeFileSync(STATUS, JSON.stringify({ ...data, updatedAt: new Date().toISOString() }, null, 2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** アクセス間隔（ミリ秒）。2026-11-15 ユーザー指定で0.1秒 */
const WAIT = 100;

async function get(url, wait = WAIT) {
  // 長いURL（日本語の住所を含む住所検索）は先頭180字で切ると別の住所と衝突するため、ハッシュで名前を付ける
  const enc = encodeURIComponent(url);
  const f = join(CACHE, enc.length <= 180 ? enc : "h_" + createHash("sha1").update(url).digest("hex"));
  if (existsSync(f)) return readFileSync(f, "utf8");
  await sleep(wait);
  const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10_000) });
  const t = res.ok ? await res.text() : "";
  writeFileSync(f, t);
  return t;
}
const kan = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const norm = (s) => (s ?? "").normalize("NFKC").replace(/[\s・･\-ー－]/g, "").toLowerCase();
const dist = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) * 111000;

const rows = JSON.parse(readFileSync(join(ROOT, `data/focus/${area}.json`), "utf8")).rows.filter((r) => (r.levels ?? 0) >= minL);

// 東京都の自治体コード。東京都内の処理では、町名検索前に対象自治体だけへ絞る。
const tokyoMuniCodes = {
  東京都千代田区: "13101", 東京都中央区: "13102", 東京都港区: "13103", 東京都新宿区: "13104",
  東京都文京区: "13105", 東京都台東区: "13106", 東京都墨田区: "13107", 東京都江東区: "13108",
  東京都品川区: "13109", 東京都目黒区: "13110", 東京都大田区: "13111", 東京都世田谷区: "13112",
  東京都渋谷区: "13113", 東京都中野区: "13114", 東京都杉並区: "13115", 東京都豊島区: "13116",
  東京都北区: "13117", 東京都荒川区: "13118", 東京都板橋区: "13119", 東京都練馬区: "13120",
  東京都足立区: "13121", 東京都葛飾区: "13122", 東京都江戸川区: "13123",
  東京都八王子市: "13201", 東京都立川市: "13202", 東京都武蔵野市: "13203", 東京都三鷹市: "13204",
  東京都府中市: "13206", 東京都調布市: "13208", 東京都町田市: "13209", 東京都小金井市: "13210",
  東京都国分寺市: "13214", 東京都多摩市: "13224",
  // 多摩地域の残りの市町村（島しょ部は対象外。2026-11-16 ユーザー指示「東京全域」）
  東京都青梅市: "13205", 東京都昭島市: "13207", 東京都小平市: "13211", 東京都日野市: "13212",
  東京都東村山市: "13213", 東京都国立市: "13215", 東京都福生市: "13218", 東京都狛江市: "13219",
  東京都東大和市: "13220", 東京都清瀬市: "13221", 東京都東久留米市: "13222", 東京都武蔵村山市: "13223",
  東京都稲城市: "13225", 東京都羽村市: "13227", 東京都あきる野市: "13228", 東京都西東京市: "13229",
  東京都瑞穂町: "13303", 東京都日の出町: "13305", 東京都檜原村: "13307", 東京都奥多摩町: "13308",
};
// 関東6県（東京都を除く）は data/focus/muni-codes-kanto.json（国土地理院 muni.js から作成）
const kantoMuniCodes = JSON.parse(readFileSync(join(ROOT, "data/focus/muni-codes-kanto.json"), "utf8")).codes;
const targetMuniCode = tokyoMuniCodes[city] ?? kantoMuniCodes[city];

// 1. 町名
const towns = new Set();
writeStatus({ city, stage: "reverse-geocoding", processed: 0, total: rows.length });
for (let i = 0; i < rows.length; i++) {
  const r = rows[i];
  if (i % 100 === 0) writeStatus({ city, stage: "reverse-geocoding", processed: i, total: rows.length });
  const j = JSON.parse((await get(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${r.lat}&lon=${r.lng}`, WAIT)) || "{}");
  if (targetMuniCode && j.results?.muniCd !== targetMuniCode) continue;
  const t = j.results?.lv01Nm;
  if (t) towns.add(t.replace(/[一二三四五六七八九十]+丁目$/, ""));
}
console.error("町", [...towns].join(" "));

// 2. 一覧
const items = new Map();
for (const t of towns) {
  writeStatus({ city, stage: "listing", town: t, processed: items.size, totalTowns: towns.size });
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
const errors = [];
const itemList = [...items.values()];
for (let i = 0; i < itemList.length; i++) {
  const it = itemList[i];
  writeStatus({ city, stage: "details-and-matching", processed: i, total: itemList.length, matched: out.length, errors: errors.length, current: { id: it.id, name: it.name } });
  let html;
  try {
    html = await get(`https://t23m-navi.jp/indexes/d/${it.id}`);
  } catch (e) {
    errors.push({ id: it.id, name: it.name, step: "detail", error: e.message });
    continue;
  }
  const s = html.replace(/<[^>]+>/g, "|").replace(/\s+/g, " ").replace(/\|( ?\|)+/g, "|");
  const o = s.slice(s.indexOf("物件概要|マンション名"));
  const field = (k) => (o.match(new RegExp(`\\|${k}\\|\\s*([^|]+)`)) ?? [])[1]?.trim() ?? "";
  const floors = Number((field("階数").match(/(\d+)階/) ?? [])[1] ?? 0);
  const seller = field("旧分譲主"), gc = field("施工会社"), built = field("築年数");
  const managerRow = html.match(/<tr\b[^>]*>\s*<th\b[^>]*>\s*管理会社\s*<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/i);
  const manager = managerRow
    ? managerRow[1].replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim()
    : field("管理会社");
  let g;
  try {
    g = JSON.parse((await get(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(it.addr)}`, WAIT)) || "[]")[0];
  } catch (e) {
    errors.push({ id: it.id, name: it.name, address: it.addr, step: "address", error: e.message });
    continue;
  }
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
console.error("取得失敗", errors.length, JSON.stringify(errors));
writeStatus({ city, stage: "complete", processed: itemList.length, total: itemList.length, matched: out.length, errors: errors.length });
