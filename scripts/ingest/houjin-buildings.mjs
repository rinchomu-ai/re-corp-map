/**
 * 全国：建物名と同じ名前の法人が、その建物の場所に登記されているものを探す（国税庁 法人番号公表データ × OSM の建物名）
 *   node scripts/ingest/houjin-buildings.mjs <法人番号 全件CSV（全国・Unicode）>
 *
 * 1. OSM の名前付き建物の索引（re-corp-map-work/out/osm-name-index.json：名前 → 建物の位置）を読む
 * 2. 法人の全件CSVを1行ずつ読み、商号（法人格を除く）が建物名と一致する法人を拾う（閉鎖済みは除く）
 *    一致：完全一致、または「〇〇ビル」「〇〇ビルディング」の〇〇が同じ
 * 3. 拾った法人の所在地を国土地理院の住所検索で座標にし、同名の建物から 60m 以内のものだけ残す（キャッシュあり・低頻度）
 * 出力: data/ingest/houjin/relations.json（publish.ts が「推定」として読む。未検証）
 *
 * 出典: 国税庁法人番号公表サイト（https://www.houjin-bangou.nta.go.jp/）のデータを加工して作成
 */
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";

const csvPath = process.argv[2];
const ROOT = join(import.meta.dirname, "..", "..");
const INDEX = process.env.OSM_NAME_INDEX ?? join(ROOT, "../re-corp-map-work/out/osm-name-index.json");
const MAX_M = 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LEGAL = /(株式会社|有限会社|合同会社|合資会社|合名会社|一般社団法人|一般財団法人|公益社団法人|公益財団法人|特定非営利活動法人|医療法人社団|医療法人財団|医療法人|社会福祉法人|学校法人|宗教法人|\(株\)|\(有\))/g;
const norm = (s) => (s ?? "").normalize("NFKC").replace(/[\s・･]/g, "").toLowerCase();
const strip = (s) => norm(s).replace(LEGAL, "");
const core = (s) => s.replace(/(ビルディング|ビル)$/, "");
const isBldgName = (s) => /(ビル|ビルディング)$/.test(s);

// 1. 建物名の索引（正規化した名前 → 元の名前と位置の一覧）
const idx = JSON.parse(readFileSync(INDEX, "utf8"));
const byName = new Map();
const byCore = new Map();
// 対象はオフィスビル・タワーマンション・マンション・アパート・ホテルの名前だけ（店舗・病院・神社・寺などは対象外）
const TARGET = /(ビル|ビルディング|タワー|レジデンス|マンション|ハイツ|コーポ|アパート|メゾン|コート|パレス|ハイム|ホテル)$/;
for (const [name, list] of Object.entries(idx)) {
  const n = norm(name);
  if (n.length < 3 || /^\d+$/.test(n) || !TARGET.test(n)) continue;
  (byName.get(n) ?? byName.set(n, []).get(n)).push({ name, list });
  if (isBldgName(n) && core(n).length >= 2) (byCore.get(core(n)) ?? byCore.set(core(n), []).get(core(n))).push({ name, list });
}
console.error("建物名", byName.size);

// 2. 法人CSV（0始まり：1=法人番号 6=商号 9=都道府県 10=市区町村 11=丁目番地 18=閉鎖年月日）
const parse = (line) => {
  const out = [];
  let cur = "", q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === "," && !q) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur.replace(/\r$/, ""));
  return out;
};
const pairs = [];
const rl = createInterface({ input: createReadStream(csvPath, "utf8"), crlfDelay: Infinity });
let lines = 0;
for await (const line of rl) {
  lines++;
  const c = parse(line);
  if (c[18] || /宗教法人/.test(c[6])) continue;
  const s = strip(c[6]);
  if (s.length < 3) continue;
  const hits = [...(byName.get(s) ?? []), ...(isBldgName(s) ? (byCore.get(core(s)) ?? []) : [])];
  if (!hits.length) continue;
  pairs.push({ no: c[1], corp: c[6], addr: c[9] + c[10] + c[11], hits });
}
console.error("法人", lines, "名前の一致", pairs.length);

// ありふれた名前（同名の建物や法人が多いもの。「八幡神社」「コスモス」など）は位置を確かめても取り違えやすく、件数も膨大になる。
// 同名の建物が3棟以下、かつ同名の法人が3社以下の名前だけを対象にする
const MAX_SAME = 3;
const corpsPer = new Map();
for (const p of pairs) for (const h of p.hits) corpsPer.set(h.name, (corpsPer.get(h.name) ?? 0) + 1);
// ただし同名が多い名前でも、法人の登記住所が建物から 25m 以内なら使う（取り違えにくい距離に限る）
const MAX_M_COMMON = 25;
for (const p of pairs) for (const h of p.hits) h.common = !(h.list.length <= MAX_SAME && corpsPer.get(h.name) <= MAX_SAME);
const MAX_COMMON = Number(process.env.HOUJIN_MAX_COMMON ?? Infinity); // 件数での除外はしない（距離 25m で絞る）。必要なら環境変数で上限を付ける
for (let i = pairs.length - 1; i >= 0; i--) {
  pairs[i].hits = pairs[i].hits.filter((h) => h.list.length <= MAX_COMMON && corpsPer.get(h.name) <= MAX_COMMON);
  if (!pairs[i].hits.length) pairs.splice(i, 1);
}
console.error("ありふれた名前を除いた一致", pairs.length);

// 3. 住所の位置で確認
const CACHE = join(ROOT, "data/ingest/houjin/geocode-cache.json");
mkdirSync(join(ROOT, "data/ingest/houjin"), { recursive: true });
const cache = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, "utf8")) : {};
const dist = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) * 111000;
const out = [];
let n = 0;
for (const p of pairs) {
  if (!(p.addr in cache)) {
    const j = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(p.addr)}`).then((r) => r.json()).catch(() => null);
    const f = j?.[0];
    // 番地まで一致した結果だけ使う（町名までしか分からない代表点は使わない）
    cache[p.addr] = f && /\d/.test(f.properties.title.normalize("NFKC").replace(/^.*?[町村区市]/, "")) ? f.geometry.coordinates : null;
    await sleep(250);
    if (++n % 200 === 0) { writeFileSync(CACHE, JSON.stringify(cache)); console.error("位置", n, "/", pairs.length); }
  }
  const pt = cache[p.addr];
  if (!pt) continue;
  for (const h of p.hits)
    for (const b of h.list) {
      const d = dist(pt, [b.lng, b.lat]);
      if (d > (h.common ? MAX_M_COMMON : MAX_M)) continue;
      const own = !/ホテル$/.test(norm(h.name)); // ホテルは運営者、それ以外（ビル・マンション等）は所有者として推定
      out.push({
        cid: b.cid,
        name: h.name,
        company: p.corp.replace(LEGAL, "").trim(),
        company_full: p.corp,
        corporate_number: p.no,
        role: own ? "owner" : "operator",
        role_label: own ? "所有者" : "運営者",
        distance_m: Math.round(d),
        note: `推定。建物名と同名の法人「${p.corp}」（法人番号${p.no}）が建物の場所（${p.addr}、建物から約${Math.round(d)}m）に登記されている。${own ? "所有者" : "運営者"}であることを直接示す資料はない`,
        source_url: `https://www.houjin-bangou.nta.go.jp/henkorireki-johoto.html?selHouzinNo=${p.no}`,
        lng: b.lng,
        lat: b.lat,
      });
    }
}
writeFileSync(CACHE, JSON.stringify(cache));
// 同じ建物に同じ法人が重複しないように
const seen = new Set();
const buildings = out.filter((x) => !seen.has(x.cid + x.corporate_number) && seen.add(x.cid + x.corporate_number));
writeFileSync(
  join(ROOT, "data/ingest/houjin/relations.json"),
  JSON.stringify({ extracted_at: new Date().toISOString(), license: "法人情報は国税庁法人番号公表サイトのデータを加工して作成。建物名は ODbL 1.0 (© OpenStreetMap contributors)", buildings }, null, 1) + "\n",
);
console.log({ pairs: pairs.length, geocoded: Object.keys(cache).length, buildings: buildings.length });
