/**
 * 全国版：「〇〇ビル」の〇〇と同じ名前の法人が、そのビルと同じ町に本店を置いていれば、所有者の候補（未確認）にする
 *   node scripts/focus/houjin-owner-all.mjs <法人番号CSV のフォルダ（全国版または県別）> [出力=data/focus/pending/houjin-owner-all.json]
 *
 * houjin-owner.mjs（重点エリアの5階建て以上）との違い
 * - 地図の全国の建物名の索引（../re-corp-map-work/out/osm-name-index.json：名前 → 建物 cid・座標）を使うので、階数に関係なく名前のある建物すべてが対象
 * - 全国版のCSV（数GB）を1行ずつ読む。メモリに載せるのは、ビル名と名前が合う法人だけ
 * - 所有者がすでに分かっている建物（地図の参考情報・research.json）は除く
 * 照合の決まり・出典の書き方は houjin-owner.mjs と同じ（同じ町に本店、同名の法人が複数なら採らない、すべて「未確認」）
 */
import { createReadStream, readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";

// --wide：「〇〇ビル」以外の名前（〇〇本社・〇〇本店・〇〇社屋・〇〇工場・〇〇会館・〇〇センター）を対象にする（2026-11-29 追加）
const WIDE = process.argv.includes("--wide");
const [csvDir, outArg] = process.argv.slice(2).filter((a) => a !== "--wide");
if (!csvDir) {
  console.error("使い方: node scripts/focus/houjin-owner-all.mjs <CSVのフォルダ> [出力]");
  process.exit(1);
}
const ROOT = join(import.meta.dirname, "..", "..");
const OUT = outArg ?? join(ROOT, "data/focus/pending/houjin-owner-all.json");
const CACHE = join(process.env.TEMP ?? "/tmp", "condo-navi-cache");
mkdirSync(CACHE, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => (s ?? "").normalize("NFKC").replace(/[\s・･]/g, "").toLowerCase();
const strip = (s) => norm(s).replace(/(株式会社|有限会社|合同会社|合資会社|合名会社|一般社団法人|一般財団法人|\(株\)|\(有\))/g, "");
const townOf = (s) => s.replace(/[一二三四五六七八九十]+丁目$/, "").replace(/\d+丁目$/, "");
const SUFFIX = /(第?[0-9０-９一二三四五六七八九十]+号?館?|本館|新館|別館|[東西南北]館|ビルディング|ビル|bldg?\.?|building)+$/i;

// 1. 地図の建物名（「〇〇ビル」の形）と、名前から作る法人名の候補
const index = JSON.parse(readFileSync(join(ROOT, "../re-corp-map-work/out/osm-name-index.json"), "utf8"));
const hints = JSON.parse(readFileSync(join(ROOT, "public/data/hints/index.json"), "utf8"));
const ownerRole = hints.roles.findIndex((r) => r[0] === "owner");
const hasOwner = new Set(Object.entries(hints.buildings).filter(([, b]) => (b[4] ?? []).some((it) => it[1] === ownerRole)).map(([c]) => c));
for (const [c, b] of Object.entries(JSON.parse(readFileSync(join(ROOT, "data/focus/research.json"), "utf8")).buildings)) if ((b.relations ?? []).some((r) => r.role === "owner")) hasOwner.add(c);
const WIDE_RE = /(第?[0-9]+)?(本社|本店|社屋|工場|会館|センター)(本館|新館|別館|[東西南北]館)?$/;
const keyToBuildings = new Map();
let nb = 0;
for (const [name, list] of Object.entries(index)) {
  const full = strip(name);
  let keys;
  if (WIDE) {
    if (/(ビル|building|bldg)/i.test(full) || !WIDE_RE.test(full)) continue;
    const core = full.replace(WIDE_RE, "").replace(/(第?[0-9]+)$/, "");
    keys = [full, ...(core.length >= 2 ? [core] : [])];
  } else {
    if (!/(ビル|building|bldg)/i.test(full)) continue;
    const core = full.replace(SUFFIX, "");
    if (core.length < 2) continue;
    keys = [full, core, core + "ビル", core + "ビルディング", core + "不動産", core + "興産", core + "地所", core + "建物"];
  }
  const bs = list.filter((b) => !hasOwner.has(b.cid));
  if (!bs.length) continue;
  nb += bs.length;
  for (const k of new Set(keys)) {
    const e = keyToBuildings.get(k) ?? keyToBuildings.set(k, []).get(k);
    for (const b of bs) e.push({ ...b, name });
  }
}
console.error("対象の建物（〇〇ビルで所有者が未確認）", nb, "名前の候補", keyToBuildings.size);

// 2. 法人番号CSVを1行ずつ読み、名前が合う法人だけ残す（CSV 0始まり: 1=法人番号 6=商号 10=市区町村 11=丁目番地 18=閉鎖年月日）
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
const corpsByKey = new Map();
let nCorp = 0;
for (const f of readdirSync(csvDir).filter((x) => x.endsWith(".csv"))) {
  const rl = createInterface({ input: createReadStream(join(csvDir, f), "utf8"), crlfDelay: Infinity });
  for await (const line of rl) {
    const q1 = line.indexOf('"');
    if (q1 < 0) continue;
    const c = parse(line);
    if (c[18] || !c[6]) continue;
    const k = strip(c[6]);
    if (!keyToBuildings.has(k)) continue;
    (corpsByKey.get(k) ?? corpsByKey.set(k, []).get(k)).push({ no: c[1], name: c[6], pref: c[9], city: c[10], street: c[11] });
    nCorp++;
  }
}
console.error("名前が合う法人", nCorp);

// 3. 候補のある建物だけ逆ジオコーダで市区町村・町名を得て、同じ町に本店がある法人を探す
const cityOf = {};
for (const f of ["muni-codes-tokyo.json", "muni-codes-kanto.json", "muni-codes-japan.json"]) {
  const p = join(ROOT, "data/focus", f);
  if (!existsSync(p)) continue;
  for (const [k, v] of Object.entries(JSON.parse(readFileSync(p, "utf8")).codes)) cityOf[v] ??= k.replace(/^(東京都|北海道|京都府|大阪府|.{2,3}県)/, "");
}
async function reverse(b) {
  const u = `https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${b.lat}&lon=${b.lng}`;
  const f = join(CACHE, encodeURIComponent(u));
  if (existsSync(f)) {
    try { return JSON.parse(readFileSync(f, "utf8") || "{}").results ?? null; } catch { return null; }
  }
  await sleep(300);
  for (const wait of [0, 30_000, 120_000]) {
    if (wait) await sleep(wait);
    try {
      const t = await (await fetch(u, { headers: { "User-Agent": "re-corp-map-research/0.1" }, signal: AbortSignal.timeout(10_000) })).text();
      writeFileSync(f, t);
      return JSON.parse(t || "{}").results ?? null;
    } catch {
      /* 回線が一時的に切れたら待ってやり直す */
    }
  }
  return null;
}
const cand = new Map(); // cid → { b, corps }
for (const [k, corps] of corpsByKey) for (const b of keyToBuildings.get(k) ?? []) {
  const e = cand.get(b.cid) ?? cand.set(b.cid, { b, corps: [] }).get(b.cid);
  e.corps.push(...corps);
}
console.error("名前が合う法人のある建物", cand.size);
const out = {};
let i = 0, skipped = 0;
for (const { b, corps } of cand.values()) {
  if (++i % 500 === 0) console.error("処理", i, "候補", Object.keys(out).length);
  const g = await reverse(b);
  const city = cityOf[g?.muniCd] ?? null;
  const town = townOf(g?.lv01Nm ?? "");
  if (!city || !town) continue;
  const uniq = [...new Map(corps.filter((k) => k.city === city && norm(k.street).startsWith(norm(town))).map((k) => [k.no, k])).values()];
  if (uniq.length !== 1) { if (uniq.length > 1) skipped++; continue; }
  const k = uniq[0];
  out[b.cid] = {
    name: b.name,
    relations: [{
      role: "owner",
      company: k.name.replace(/株式会社|有限会社/g, "").trim(),
      source_url: `https://www.houjin-bangou.nta.go.jp/henkorireki-johoto.html?selHouzinNo=${k.no}`,
      note: `未確認：${WIDE ? "建物名" : "ビル名"}と同じ名前の法人（${k.name}・法人番号${k.no}）の本店が同じ町（${k.pref}${city}${k.street}）にある。自社ビルの可能性（本店を借りているだけの場合もある）。出典：国税庁法人番号公表サイト`,
    }],
    unknown: [],
  };
}
writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n");
console.error(`所有者の候補 ${Object.keys(out).length}棟（同じ町に同名の法人が複数あって採らなかった ${skipped}棟）→ ${OUT}`);
