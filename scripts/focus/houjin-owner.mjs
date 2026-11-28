/**
 * 「〇〇ビル」の〇〇と同じ名前の法人が、そのビルと同じ町に本店を置いていれば、所有者の候補（未確認）にする
 *   node scripts/focus/houjin-owner.mjs <法人番号CSV のフォルダ> [エリア=tokyo] [最小階数=3] [出力=data/focus/pending/houjin-owner-tokyo.json]
 *
 * - 法人番号は国税庁法人番号公表サイトの全件データ（都道府県別・CSV・Unicode）。利用規約に従い出典を明記する
 * - 対象は名前のある建物のうち、地図の関係にも research.json にも所有者がまだないもの
 * - 名前で候補を絞ってから、候補のある建物だけ国土地理院の逆ジオコーダで市区町村・町名を得る（結果は condo-navi と同じ一時フォルダにキャッシュ）
 * - 法人の本店が同じ市区町村・同じ町にあるものだけを採る。本店があっても借りているだけのこともあるので、すべて note に「未確認」と書く
 * - 個人名のビル（「佐藤ビル」など）は、同名の法人がなければ何も出さない。同名の法人が同じ町に複数あれば、取り違えを避けて採らない
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const [csvDir, area = "tokyo", minLArg = "3", outArg] = process.argv.slice(2);
if (!csvDir) {
  console.error("使い方: node scripts/focus/houjin-owner.mjs <CSVのフォルダ> [エリア] [最小階数] [出力]");
  process.exit(1);
}
const ROOT = join(import.meta.dirname, "..", "..");
const OUT = outArg ?? join(ROOT, `data/focus/pending/houjin-owner-${area}.json`);
const CACHE = join(process.env.TEMP ?? "/tmp", "condo-navi-cache");
mkdirSync(CACHE, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => (s ?? "").normalize("NFKC").replace(/[\s・･]/g, "").toLowerCase();
const strip = (s) => norm(s).replace(/(株式会社|有限会社|合同会社|合資会社|合名会社|一般社団法人|一般財団法人|\(株\)|\(有\))/g, "");
const kanjiNum = (s) => s.replace(/[一二三四五六七八九十]+丁目$/, "").replace(/\d+丁目$/, "");

// CSV（0始まり）: 1=法人番号 6=商号 10=市区町村 11=丁目番地 18=閉鎖年月日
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
const byName = new Map();
let nCorp = 0;
for (const f of readdirSync(csvDir).filter((x) => x.endsWith(".csv"))) {
  for (const line of readFileSync(join(csvDir, f), "utf8").split("\n")) {
    if (!line) continue;
    const c = parse(line);
    if (c[18] || !c[6]) continue; // 閉鎖済みは除く
    const k = strip(c[6]);
    if (k.length < 2) continue;
    (byName.get(k) ?? byName.set(k, []).get(k)).push({ no: c[1], name: c[6], city: c[10], street: c[11] });
    nCorp++;
  }
}
console.error("法人", nCorp);

// 所有者がすでに分かっている建物は除く
const research = JSON.parse(readFileSync(join(ROOT, "data/focus/research.json"), "utf8")).buildings;
const hasOwner = (r) => (r.roles?.owner?.length ?? 0) > 0 || (research[r.cid]?.relations ?? []).some((x) => x.role === "owner");
const rows = JSON.parse(readFileSync(join(ROOT, `data/focus/${area}.json`), "utf8")).rows.filter((r) => r.name && (r.levels ?? 0) >= Number(minLArg) && !hasOwner(r));

const SUFFIX = /(第?[0-9０-９一二三四五六七八九十]+号?館?|本館|新館|別館|[東西南北]館|ビルディング|ビル|bldg?\.?|building)+$/i;
const cands = [];
for (const r of rows) {
  const full = strip(r.name);
  if (!/(ビル|building|bldg)/i.test(full)) continue; // 「〇〇ビル」の形の名前だけ
  const core = full.replace(SUFFIX, "");
  if (core.length < 2) continue;
  const keys = new Set([full, core, core + "ビル", core + "ビルディング", core + "不動産", core + "興産", core + "地所", core + "建物"]);
  const hits = [...keys].flatMap((k) => byName.get(k) ?? []);
  if (hits.length) cands.push({ r, hits });
}
console.error("名前が合う候補のある建物", cands.length);

async function reverse(r) {
  const u = `https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${r.lat}&lon=${r.lng}`;
  const f = join(CACHE, encodeURIComponent(u));
  if (existsSync(f)) {
    try { return JSON.parse(readFileSync(f, "utf8") || "{}").results ?? null; } catch { return null; }
  }
  await sleep(300);
  try {
    const t = await (await fetch(u, { headers: { "User-Agent": "re-corp-map-research/0.1" }, signal: AbortSignal.timeout(10_000) })).text();
    writeFileSync(f, t);
    return JSON.parse(t || "{}").results ?? null;
  } catch {
    return null;
  }
}
// 市区町村コード → 市区町村名（都道府県名を除く。政令市は「札幌市中央区」の形で、法人番号CSVの市区町村欄と同じ）
const cityOf = {};
for (const f of ["muni-codes-tokyo.json", "muni-codes-kanto.json", "muni-codes-japan.json"]) {
  const p = join(ROOT, "data/focus", f);
  if (!existsSync(p)) continue;
  for (const [k, v] of Object.entries(JSON.parse(readFileSync(p, "utf8")).codes)) cityOf[v] ??= k.replace(/^(東京都|北海道|京都府|大阪府|.{2,3}県)/, "");
}

const out = {};
let n = 0, skipped = 0;
for (const { r, hits } of cands) {
  const g = await reverse(r);
  const city = cityOf[g?.muniCd] ?? null;
  const town = kanjiNum(g?.lv01Nm ?? "");
  if (!city || !town) continue;
  const same = hits.filter((k) => k.city === city && norm(k.street).startsWith(norm(town)));
  const uniq = [...new Map(same.map((k) => [k.no, k])).values()];
  if (uniq.length !== 1) { if (uniq.length > 1) skipped++; continue; }
  const k = uniq[0];
  out[r.cid] = {
    name: r.name,
    relations: [{
      role: "owner",
      company: k.name.replace(/株式会社|有限会社/g, "").trim(),
      source_url: `https://www.houjin-bangou.nta.go.jp/henkorireki-johoto.html?selHouzinNo=${k.no}`,
      note: `未確認：ビル名と同じ名前の法人（${k.name}・法人番号${k.no}）の本店が同じ町（${city}${k.street}）にある。自社ビルの可能性（本店を借りているだけの場合もある）。出典：国税庁法人番号公表サイト`,
    }],
    unknown: [],
  };
  n++;
}
writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n");
console.error(`所有者の候補 ${n}棟（同じ町に同名の法人が複数あって採らなかった ${skipped}棟）→ ${OUT}`);
