// TOKYO RENT で掲載が終わり位置が取れなかった建物を、マンションナビ（t23m-navi.jp）の町別一覧の「名前・住所」から探して位置を付ける。
// 2026-12-06（ユーザー「トークン使わないものから順に」）。一覧は scripts/focus/condo-navi.mjs が取ったキャッシュ（%TEMP%/condo-navi-cache）を読み、
// 足りない区は町別一覧を取り足す（robots.txt で許可された /list/ だけ・0.3秒間隔）。住所は国土地理院の住所検索で座標にする。
//   node scripts/focus/tokyorent-gone.mjs → data/focus/pending/tokyorent-brands.json の位置なしの行に lat/lng/addr/addr_src を書き足す
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CACHE = join(process.env.TEMP ?? "/tmp", "condo-navi-cache");
mkdirSync(CACHE, { recursive: true });
const FILE = "data/focus/pending/tokyorent-brands.json";
const UA = "Mozilla/5.0 (research; re-corp-map)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  const enc = encodeURIComponent(url);
  const f = join(CACHE, enc.length <= 180 ? enc : "h_" + createHash("sha1").update(url).digest("hex"));
  if (existsSync(f)) return readFileSync(f, "utf8");
  await sleep(300);
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15_000) });
      const t = await r.text();
      if (r.ok) writeFileSync(f, t);
      return t;
    } catch (e) {
      if (i >= 3) return "";
      await sleep(5000 * (i + 1));
    }
  }
}
const LATIN = [[/comforia/gi, "コンフォリア"], [/residia/gi, "レジディア"], [/castalia/gi, "カスタリア"], [/brillia/gi, "ブリリア"], [/proud/gi, "プラウド"], [/branz/gi, "ブランズ"], [/park ?axis/gi, "パークアクシス"], [/park ?habio/gi, "パークハビオ"], [/park ?court/gi, "パークコート"], [/park ?tower/gi, "パークタワー"]];
const key = (s) => LATIN.reduce((t, [re, k]) => t.replace(re, k), s.normalize("NFKC")).replace(/[\s・･\-ー－()（）]|ザ|THE|棟/gi, "").replace(/第1/g, "第一").replace(/Ⅱ/g, "2").replace(/Ⅲ/g, "3").toLowerCase();

// 1. 一覧ページ（キャッシュ）から 名前→住所
const re = /<h4 class="apartment-name"><a href="\/indexes\/d\/(\d+)">([^<]+)<\/a>[\s\S]*?<p class="apartment-address">([^<]+)<\/p>/g;
const byKey = new Map();
function harvest(html) {
  let m;
  while ((m = re.exec(html))) {
    const k = key(m[2]);
    const cur = byKey.get(k) ?? [];
    if (!cur.some((c) => c.id === m[1])) cur.push({ id: m[1], name: m[2].trim(), addr: m[3].trim() });
    byKey.set(k, cur);
  }
}
for (const f of readdirSync(CACHE)) {
  if (!f.startsWith("https%3A%2F%2Ft23m-navi.jp%2Flist") && !f.startsWith("h_")) continue;
  const t = readFileSync(join(CACHE, f), "utf8");
  if (t.includes("apartment-name")) harvest(t);
}
console.log("キャッシュの物件名", byKey.size);

const data = JSON.parse(readFileSync(FILE, "utf8"));
const gone = data.rows.filter((r) => !r.lat);
const find = (name) => {
  const k = key(name);
  return byKey.get(k) ?? byKey.get(k.replace(/(east|west|north|south|[a-z])$/i, "")) ?? null;
};

// 2. 見つからない建物の名前に入っている区の、町別一覧を取り足す（区の全町。区名は掲載名からはわからないので、TOKYO RENT の主な区）
const missing = gone.filter((r) => !find(r.name));
console.log("掲載終了", gone.length, "キャッシュで見つかる", gone.length - missing.length);
if (missing.length && !process.argv.includes("--no-fetch")) {
  const WARDS = ["千代田区", "中央区", "港区", "新宿区", "渋谷区", "目黒区", "品川区", "文京区", "台東区", "江東区", "世田谷区", "中野区", "杉並区", "豊島区", "大田区", "北区", "墨田区", "荒川区"];
  for (const w of WARDS) {
    // 区のページ（/list/東京都港区?page=N）に区の物件が全部並ぶ（1ページ約150件）
    let p = 1;
    for (; p <= 300; p++) {
      const html = await get(`https://t23m-navi.jp/list/${encodeURIComponent("東京都" + w)}${p > 1 ? `?page=${p}` : ""}`);
      harvest(html);
      if (!html.includes(`page=${p + 1}`)) break;
    }
    console.log(w, "ページ", p, "物件名", byKey.size);
  }
}

// 3. 住所 → 座標（国土地理院）
let got = 0;
for (const r of gone) {
  const hits = find(r.name);
  if (!hits || hits.length !== 1) continue;
  const addr = hits[0].addr.replace(/\s+/g, "");
  const js = await get(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(addr)}`);
  let g;
  try {
    g = JSON.parse(js)?.[0];
  } catch {}
  if (!g) continue;
  const [lng, lat] = g.geometry.coordinates;
  Object.assign(r, { lat, lng, addr, addr_src: `https://t23m-navi.jp/indexes/d/${hits[0].id}`, geo: "住所（国土地理院の住所検索）" });
  got++;
}
writeFileSync(FILE, JSON.stringify(data, null, 1) + "\n");
console.log("位置を付けた", got, "/", gone.length);
