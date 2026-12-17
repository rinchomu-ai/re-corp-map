// マンションナビ（t23m-navi.jp）の都道府県・区市町村ごとの一覧にある分譲マンション（名前・住所）を、住所の位置で地図の建物に結び付け、
//  1) 地図の建物に名前がなければ、その名前を「名前の手がかり」として残す（data/ingest/name-inferred/navi-names.json）
//  2) 名前がブランド表（data/curated/brands.json）に合えば、ブランドの会社を「未確認」の関係にする（data/focus/pending/navi-brands.json）
// 2026-12-06 ユーザー指示「会社を1000単位で増やせるやつ。できればマンション、オフィスビルで」。トークンを使わず裏で流す。
//   node scripts/focus/navi-names.mjs 東京都 神奈川県 …   （引数なしなら東京都）
// - 一覧は /list/<都道府県市区町村>?page=N（robots.txt で許可）。0.3秒間隔・キャッシュは %TEMP%/condo-navi-cache（condo-navi.mjs と共通）
// - 住所 → 座標は国土地理院の住所検索（キャッシュあり）。座標 → 建物は scripts/focus/tiles-at.ts（点を含む建物だけ）
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CACHE = join(process.env.TEMP ?? "/tmp", "condo-navi-cache");
mkdirSync(CACHE, { recursive: true });
const UA = "Mozilla/5.0 (research; re-corp-map)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, wait = 300) {
  const enc = encodeURIComponent(url);
  const f = join(CACHE, enc.length <= 180 ? enc : "h_" + createHash("sha1").update(url).digest("hex"));
  if (existsSync(f)) return readFileSync(f, "utf8");
  await sleep(wait);
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20_000) });
      const t = await r.text();
      if (r.ok) writeFileSync(f, t);
      return t;
    } catch {
      if (i >= 3) return "";
      await sleep(10_000 * (i + 1));
    }
  }
}

const PREFS = process.argv.slice(2).length ? process.argv.slice(2) : ["東京都"];
const WORK = join(process.env.TEMP ?? "/tmp", "navi-names");
mkdirSync(WORK, { recursive: true });
const re = /<h4 class="apartment-name"><a href="\/indexes\/d\/(\d+)">([^<]+)<\/a>[\s\S]*?<p class="apartment-address">([^<]+)<\/p>/g;

// 1. 一覧：都道府県のページから区市町村のリンクを拾い、区市町村ごとに全ページ
const items = new Map();
for (const pref of PREFS) {
  const top = await get(`https://t23m-navi.jp/list/${encodeURIComponent(pref)}`);
  let cities = [...new Set([...top.matchAll(/href="(?:https:\/\/t23m-navi\.jp)?\/list\/([^"?#]+)"/g)].map((m) => decodeURIComponent(m[1])).filter((c) => c.startsWith(pref) && c !== pref))];
  // 都道府県のページに区市町村のリンクがないときは、都道府県のページ自体を全ページ読む（区のページと同じく全物件が並ぶ）
  if (!cities.length) cities = [pref];
  console.log(pref, "区市町村", cities.length);
  for (const c of cities) {
    for (let p = 1; p <= 400; p++) {
      const html = await get(`https://t23m-navi.jp/list/${encodeURIComponent(c)}${p > 1 ? `?page=${p}` : ""}`);
      let m, n = 0;
      re.lastIndex = 0;
      while ((m = re.exec(html))) {
        n++;
        items.set(m[1], { id: m[1], name: m[2].trim(), addr: m[3].trim().replace(/\s+/g, "") });
      }
      if (!n || !html.includes(`page=${p + 1}`)) break;
    }
    console.log(" ", c, "累計", items.size);
  }
}

// 2. 住所 → 座標（国土地理院）。号まであるものだけ（丁目までだと別の建物に当たる）
const list = [...items.values()].filter((it) => /\d+[-－ー−‐]\d+|\d+番地?\d*|\d+号/.test(it.addr.normalize("NFKC")));
const pts = [];
const keep = [];
// 3件ずつ並べて調べる（1件ずつだと10万件で丸1日かかったため。2026-12-07）
for (let i = 0; i < list.length; i += 3) {
  const part = list.slice(i, i + 3);
  const res = await Promise.all(part.map((it) => get(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(it.addr)}`, 250)));
  part.forEach((it, k) => {
    let g;
    try {
      g = JSON.parse(res[k])?.[0];
    } catch {}
    if (!g) return;
    pts.push(g.geometry.coordinates);
    keep.push(it);
  });
  if (i % 6000 === 0) console.log(" 住所", i, "/", list.length);
}
console.log("物件", items.size, "号までの住所", list.length, "座標", keep.length);
const ptsFile = join(WORK, "pts.json"), outFile = join(WORK, "at.json");
writeFileSync(ptsFile, JSON.stringify(pts));
execFileSync(process.execPath, [join(import.meta.dirname, "../../node_modules/tsx/dist/cli.mjs"), join(import.meta.dirname, "tiles-at.ts"), ptsFile, outFile], { stdio: "inherit" });
const at = JSON.parse(readFileSync(outFile, "utf8"));

// 3. 名前の手がかり・ブランドの関係
const brands = JSON.parse(readFileSync("data/curated/brands.json", "utf8")).brands.map((b) => ({ ...b, re: new RegExp(b.inside ? `(?:${b.pattern})|(?:${b.inside})` : b.pattern, b.flags ?? "") }));
const namesFile = "data/ingest/name-inferred/navi-names.json";
const names = existsSync(namesFile) ? JSON.parse(readFileSync(namesFile, "utf8")) : { about: "", buildings: {} };
names.about = "マンションナビ（t23m-navi.jp）の一覧の分譲マンション名を、住所（国土地理院の住所検索）の位置で地図の建物に結び付けたもの。地図の建物に名前がないところの手がかり。未確認";
const add = existsSync("data/focus/pending/navi-brands.json") ? JSON.parse(readFileSync("data/focus/pending/navi-brands.json", "utf8")) : {};
let named = 0, branded = 0;
for (let i = 0; i < keep.length; i++) {
  const b = at[i], it = keep[i];
  if (!b) continue;
  if (!b.name) {
    names.buildings[b.cid] = { name: it.name, addr: it.addr, src: `https://t23m-navi.jp/indexes/d/${it.id}`, lng: pts[i][0], lat: pts[i][1] };
    named++;
  }
  // 地図の建物に別の名前があるときは、ブランドを付けない（住所の点が隣の建物に落ちていることがある）
  if (b.name && b.name.normalize("NFKC").replace(/\s/g, "") !== it.name.normalize("NFKC").replace(/\s/g, "")) continue;
  const nm = it.name.normalize("NFKC").replace(/\s+/g, "");
  const br = brands.find((x) => /マンション/.test(x.category) && x.re.test(nm));
  if (!br) continue;
  const e = (add[b.cid] ??= { name: b.name ?? it.name, relations: [] });
  if (e.relations.some((r) => r.company === br.company)) continue;
  e.relations.push({ role: br.role, company: br.company, source_url: `https://t23m-navi.jp/indexes/d/${it.id}`, note: `マンションナビの「${it.name}」（${it.addr}）。ブランド「${br.name}」から推定。地図の建物とは住所の位置で対応・未確認` });
  branded++;
}
writeFileSync(namesFile, JSON.stringify(names, null, 1) + "\n");
writeFileSync("data/focus/pending/navi-brands.json", JSON.stringify(add, null, 1) + "\n");
console.log("名前の手がかり", named, "ブランドの関係", branded, "（累計の建物", Object.keys(add).length, "）");
