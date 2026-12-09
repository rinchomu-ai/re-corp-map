/**
 * 品川駅周辺：at-office のエリア一覧（港南/高輪/白金台、空室なしも含む全件）を取り、
 * 地図の建物（data/focus/shinagawa.json の rows）と座標・階数で対応づける
 *   node scripts/focus/area-shinagawa-atoffice.mjs <キャッシュ.json> <出力.json> [エリア（既定 tokyo/minato-ku/kounan-takanawa-shiroganedai）]
 *  - キャッシュ.json：一覧の取得結果（なければ取得して保存。アクセスは1.5秒空ける）
 *  - 出力.json：area-shinagawa-add.mjs に渡せる形。名前・竣工年は入れ、関係はビル名に会社名が入っているものだけ「未確認」で入れる
 *  - 対応の条件：距離30m以内、両方に階数があれば差1以内。いちばん近いもの
 * at-office は賃貸仲介サイトで所有者は載っていない。ビル名は次の検索の手がかり
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const [cachePath, outPath, areaPath] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 3つめの引数でエリアを変えられる（例 tokyo/shinagawa-ku/shinagawa-osaki-ooi）
const BASE = `https://www.at-office.jp/area/${areaPath ?? "tokyo/minato-ku/kounan-takanawa-shiroganedai"}/`;

async function fetchAll() {
  const all = [];
  for (let page = 1; page < 40; page++) {
    const u = `${BASE}?room_available=all&limit=50&page=${page}`;
    const h = await (await fetch(u, { headers: { "User-Agent": "Mozilla/5.0" } })).text();
    const m = h.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s);
    const recs = m ? JSON.parse(m[1]).props.pageProps.buildings.records : [];
    if (!recs.length) break;
    for (const r of recs)
      all.push({
        id: r.building_id, name: r.building_name, addr: `${r.city}${r.street}${r.street_other ?? ""}`,
        lat: r.gmap_static_latitude, lng: r.gmap_static_longitude, floors: r.number_of_groundfloors, year: r.completion_year,
      });
    console.error("page", page, all.length);
    await sleep(1500);
  }
  return all;
}

const list = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : await fetchAll();
writeFileSync(cachePath, JSON.stringify(list, null, 1));

// ビル名に会社名がそのまま入っているもの（所有の推定。未確認として出す）
const OWNER_RULES = [
  [/^京急/, "京浜急行電鉄"],
  [/^NBF/i, "日本ビルファンド投資法人"],
  [/住友不動産/, "住友不動産"],
  [/ヒューリック/, "ヒューリック"],
  [/^Daiwa/i, "大和証券オフィス投資法人"],
  [/東急/, "東急不動産"],
  [/^オリックス/, "オリックス"],
  [/太陽生命/, "太陽生命保険"],
  [/明治安田/, "明治安田生命保険"],
  [/日本生命|ニッセイ/, "日本生命保険"],
  [/第一生命/, "第一生命保険"],
  [/住友生命/, "住友生命保険"],
  [/野村不動産|^NOF/, "野村不動産"],
  [/^JRE|^JR/, "東日本旅客鉄道"],
  [/^A-PLACE/i, "アクティビア・プロパティーズ投資法人"],
  [/^KDX/i, "KDX不動産投資法人"],
  [/^スターゼン/, "スターゼン"],
];
// 名前の比較用（全角半角・空白・「ビル」等をそろえる）
const norm = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/[\s・･]/g, "").replace(/ビルディング|ビルヂング|building|ビル$/g, "");
// 地図側の名前が「名前なし」「〜が入る建物」なら、ビル名を当ててよい
const anonymous = (r) => !r.name || /が入る建物/.test(r.name);
const sameName = (a, b) => { const x = norm(a), y = norm(b); if (!x || !y) return false; const [s, l] = x.length <= y.length ? [x, y] : [y, x]; return s.length >= 3 && s.length / l.length >= 0.6 && l.includes(s); };

const rows = JSON.parse(readFileSync(join(ROOT, "data", "focus", "shinagawa.json"), "utf8")).rows;
const dist = (a, b, c, d) => Math.hypot((a - c) * 111000, (b - d) * 91000);
const out = {};
const used = new Set();
const cands = [];
for (const r of rows) {
  for (const b of list) {
    if (!b.lat) continue;
    const d = dist(r.lat, r.lng, b.lat, b.lng);
    if (d > 30) continue;
    if (r.levels && b.floors && Math.abs(r.levels - b.floors) > 1) continue;
    const same = sameName(r.name, b.name);
    if (!same && !anonymous(r)) continue; // 地図に別の名前がある建物には当てない
    cands.push({ r, b, d: same ? d - 1000 : d }); // 名前が一致するものを先に対応させる
  }
}
cands.sort((x, y) => x.d - y.d);
const done = new Set();
for (const { r, b, d } of cands) {
  if (done.has(r.cid) || used.has(b.id)) continue;
  const dd = d < 0 ? d + 1000 : d;
  done.add(r.cid); used.add(b.id);
  const url = `https://www.at-office.jp/detail/${b.id}/`;
  const e = { name: r.name && !/が入る建物/.test(r.name) ? r.name : b.name, relations: [], at_office: { name: b.name, addr: b.addr, floors: b.floors, year: b.year, dist: Math.round(dd), name_match: sameName(r.name, b.name), url } };
  if (Number.isInteger(b.year)) e.completed_year = b.year;
  for (const [re, company] of OWNER_RULES) {
    if (!re.test(b.name.normalize("NFKC"))) continue;
    e.relations.push({ role: "owner", company, source_url: url, note: `未確認：ビル名「${b.name}」（${b.addr}、地上${b.floors ?? "?"}階、${b.year ?? "?"}年竣工）から推定。地図の建物とは座標${Math.round(dd)}mで対応` });
    break;
  }
  out[r.cid] = e;
}
writeFileSync(outPath, JSON.stringify(out, null, 1));
console.log({ 一覧: list.length, 対応した建物: Object.keys(out).length, 関係あり: Object.values(out).filter((e) => e.relations.length).length });
