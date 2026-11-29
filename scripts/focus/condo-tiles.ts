/**
 * マンションナビの物件を、全国の建物の形（../re-corp-map-work/out/japan-buildings.pmtiles）に当て直す
 *   npx tsx scripts/focus/condo-tiles.ts <出力フォルダ> <市区町村,市区町村,...|all> [何本目/何本中=1/1]
 *
 * condo-navi.mjs は「5階建て以上の一覧の建物で、階数が±1で合うもの」にしか当てないので、
 * 3〜4階のマンションや、一覧にない建物に建つ物件が落ちていた。ここでは
 *  - これまでの結果（ops/state/condo/星/星.tsv）で当たった物件は飛ばす
 *  - 物件の住所を座標にし、その点を含む建物の形を引く（建物の形の外なら使わない）
 *  - 建物の名前が物件名と合えば、施工会社・旧分譲主・管理会社を関係にする
 *  - 名前のない建物なら、階数が合う（建物の階数が分からないときは問わない）ものだけ「未確認（位置だけで対応）」として関係にする
 *    （ユーザー方針：7割の情報も使う。建物ごとの指摘で直す）
 *  - 名前が別の建物、1棟に別名の物件が2件以上当たった建物は使わない
 * 一覧は市区町村まるごと（町ごとではない）。取得は condo-navi.mjs と同じキャッシュ・同じ間隔（0.1秒）。市区町村ごとに <出力フォルダ>/<市区町村>.json を書き、あるものは飛ばす（途中から再開できる）
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { TileLocator } from "../lib/locate";

const [outDir, cityArg, partArg = "1/1"] = process.argv.slice(2);
const ROOT = join(import.meta.dirname, "..", "..");
const CACHE = join(process.env.TEMP ?? "/tmp", "condo-navi-cache");
const UA = "re-corp-map-research/0.1";
const WAIT = 100;
mkdirSync(outDir, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(url: string): Promise<string> {
  const enc = encodeURIComponent(url);
  const f = join(CACHE, enc.length <= 180 ? enc : "h_" + createHash("sha1").update(url).digest("hex"));
  if (existsSync(f)) return readFileSync(f, "utf8");
  await sleep(WAIT);
  let res: Response | null = null;
  for (const backoff of [30_000, 120_000, 300_000, null]) {
    try {
      res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10_000) });
      break;
    } catch (e: any) {
      if (backoff === null) throw e;
      console.error("取り直し", url, e.cause?.code ?? e.message);
      await sleep(backoff);
    }
  }
  const t = res!.ok ? await res!.text() : "";
  writeFileSync(f, t);
  return t;
}
const norm = (s: string | null | undefined) => (s ?? "").normalize("NFKC").replace(/[\s・･\-ー－]/g, "").toLowerCase();

// 都道府県 → 建物一覧のキー
const PREF_KEY: Record<string, string> = { 東京都: "tokyo", 神奈川県: "kanagawa", 埼玉県: "saitama", 千葉県: "chiba", 茨城県: "ibaraki", 栃木県: "tochigi", 群馬県: "gunma" };
const pj = join(ROOT, "data/focus/prefs-japan.json");
if (existsSync(pj)) for (const [k, p] of Object.entries<any>(JSON.parse(readFileSync(pj, "utf8")).prefs)) PREF_KEY[p.pref] = k;
const muni: Record<string, string> = {};
for (const f of ["muni-codes-tokyo.json", "muni-codes-kanto.json", "muni-codes-japan.json"]) {
  const p = join(ROOT, "data/focus", f);
  if (existsSync(p)) Object.assign(muni, JSON.parse(readFileSync(p, "utf8")).codes);
}

// これまでの結果（当たった物件・市区町村の一覧）
const done = new Set<string>();
const allCities = new Set<string>();
const SD = join(ROOT, "ops/state/condo");
for (const run of readdirSync(SD)) {
  const d = join(SD, run);
  if (!statSync(d).isDirectory()) continue;
  for (const f of readdirSync(d)) {
    if (f.endsWith(".tsv")) for (const l of readFileSync(join(d, f), "utf8").split(/\r?\n/)) { const u = l.split("\t")[12]; if (u?.startsWith("http")) done.add(u); }
    if (f === "progress.json") for (const c of JSON.parse(readFileSync(join(d, f), "utf8")).cities ?? []) allCities.add(c);
  }
}
let cities = cityArg === "all" ? [...allCities].sort() : cityArg.split(",");
const [pi, pn] = partArg.split("/").map(Number);
cities = cities.filter((_, i) => i % pn === pi - 1);
console.error(`当たり済みの物件 ${done.size}件／市区町村 ${cities.length}（${partArg}）`);

// サイトの一覧は、郡の町村を「神奈川県高座郡寒川町」のように郡名付きで持つ（郡名なしの URL は一覧の先頭に転送される）。
// 県のページ（/list/<都道府県>）の一覧から、郡名付きの名前を引く（2026-11-29：これまで郡の町村は0件になっていた）
const prefLinks = new Map<string, string[]>();
async function siteName(city: string, pref: string): Promise<string> {
  if (!prefLinks.has(pref)) {
    let html = "";
    try { html = await get(`https://t23m-navi.jp/list/${encodeURIComponent(pref)}`); } catch { /* */ }
    prefLinks.set(pref, [...new Set([...html.matchAll(/href="(?:https:\/\/t23m-navi\.jp)?\/list\/([^"?#]+)"/g)].map((m) => { try { return decodeURIComponent(m[1]); } catch { return ""; } }))]);
  }
  const links = prefLinks.get(pref)!;
  if (links.includes(city)) return city;
  const rest = city.slice(pref.length);
  return links.find((x) => x.startsWith(pref) && /郡/.test(x) && x.endsWith(rest) && x.slice(pref.length).replace(/^[^郡]+郡/, "") === rest) ?? city;
}

const tiles = await TileLocator.open(join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles"));
const STATUS = join(outDir, `status-${pi}.json`);
let tot = { cities: 0, items: 0, inShape: 0, buildings: 0, relations: 0 };

for (const city of cities) {
  const outFile = join(outDir, `${city}.json`);
  if (existsSync(outFile)) continue;
  const pref = Object.keys(PREF_KEY).find((p) => city.startsWith(p));
  if (!pref) continue;
  // 1. 市区町村まるごとの一覧（/list/<市区町村>?page=N、30件ずつ）。町ごとに引くより漏れが少なく、3〜4階建てしかない町も入る
  const items = new Map<string, { id: string; name: string; addr: string }>();
  const listName = await siteName(city, pref);
  for (let p = 1; p <= 1000; p++) {
    let html = "";
    try { html = await get(`https://t23m-navi.jp/list/${encodeURIComponent(listName)}${p > 1 ? `?page=${p}` : ""}`); } catch { break; }
    const re = /<h4 class="apartment-name"><a href="\/indexes\/d\/(\d+)">([^<]+)<\/a>[\s\S]*?<p class="apartment-address">([^<]+)<\/p>/g;
    let m, n = 0;
    while ((m = re.exec(html))) { n++; items.set(m[1], { id: m[1], name: m[2].trim(), addr: m[3].trim() }); }
    if (n < 30) break;
  }
  // 3. 住所 → 建物の形 → 物件ページ
  type Hit = { cid: string; tname: string | null; tlev: number | null; it: { id: string; name: string; addr: string }; floors: number; built: string; seller: string; gc: string; manager: string; url: string; byName: boolean };
  const hits: Hit[] = [];
  let k = 0;
  for (const it of items.values()) {
    if (++k % 50 === 0) writeFileSync(STATUS, JSON.stringify({ city, processed: k, total: items.size, hits: hits.length, tot, at: new Date().toISOString() }));
    const url = "https://t23m-navi.jp/indexes/d/" + it.id;
    if (done.has(url)) continue;
    tot.items++;
    let pt: [number, number] | undefined;
    let title = "";
    try {
      const g = JSON.parse((await get(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(it.addr)}`)) || "[]")[0];
      pt = g?.geometry?.coordinates;
      title = (g?.properties?.title ?? "").normalize("NFKC");
    } catch { continue; }
    if (!pt) continue;
    // 番地まで当たらず、丁目・町の代表点になったものは使わない（その点にたまたまある別の建物に当たるため）
    if (!/\d/.test(title.replace(/^.*(丁目|町|村)/, ""))) continue;
    const t = await tiles.at(pt[0], pt[1], 0);
    if (!t?.exact || !t.cid) continue;
    const byName = !!t.name && norm(t.name).length >= 2 && (norm(t.name) === norm(it.name) || norm(it.name).includes(norm(t.name)) || norm(t.name).includes(norm(it.name)));
    if (t.name && !byName) continue; // 名前のある別の建物
    tot.inShape++;
    let html: string;
    try { html = await get(url); } catch { continue; }
    const s = html.replace(/<[^>]+>/g, "|").replace(/\s+/g, " ").replace(/\|( ?\|)+/g, "|");
    const o = s.slice(s.indexOf("物件概要|マンション名"));
    const field = (f: string) => (o.match(new RegExp(`\\|${f}\\|\\s*([^|]+)`)) ?? [])[1]?.trim() ?? "";
    const floors = Number((field("階数").match(/(\d+)階/) ?? [])[1] ?? 0);
    const mr = html.match(/<tr\b[^>]*>\s*<th\b[^>]*>\s*管理会社\s*<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/i);
    const manager = mr ? mr[1].replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim() : field("管理会社");
    const tlev = t.levels ?? null;
    if (!byName && (!floors || (tlev && Math.abs(tlev - floors) > 1))) continue; // 位置だけのときは階数が合うものだけ
    hits.push({ cid: t.cid, tname: t.name ?? null, tlev, it, floors, built: field("築年数"), seller: field("旧分譲主"), gc: field("施工会社"), manager, url, byName });
  }
  // 4. 関係にする（1棟に別名の物件が2件以上なら使わない）
  const byCid = new Map<string, Hit[]>();
  for (const h of hits) (byCid.get(h.cid) ?? byCid.set(h.cid, []).get(h.cid)!).push(h);
  const out: Record<string, any> = {};
  let rel = 0;
  for (const [cid, hs] of byCid) {
    const names = new Set(hs.map((h) => norm(h.it.name).replace(/\d+号棟$|[a-z]棟$|東棟|西棟|南棟|北棟/g, "")));
    if (names.size > 1 && !hs.every((h) => h.byName)) continue;
    const e = (out[cid] ??= { name: hs[0].tname ?? hs[0].it.name, relations: [], unknown: [] });
    for (const h of hs) {
      const pos = h.byName ? "" : `未確認（位置だけで対応：住所の点を含む建物${h.tlev ? `・地図の階数${h.tlev}` : "・地図の階数なし"}）。`;
      const b = (h.built ?? "").split("（")[0];
      const head = `${pos}${b}築・${h.floors}階（マンションナビ「${h.it.name}」${h.it.addr}）。`;
      const add = (role: string, company: string, note: string) => {
        company = company.replace(/株式会社|有限会社/g, "").trim();
        if (!company || /^(?:-|－|—|不明|なし|未登録)$/.test(company)) return;
        if (e.relations.some((r: any) => r.role === role && r.company === company)) return;
        e.relations.push({ role, company, source_url: h.url, note: head + note });
        rel++;
      };
      if (h.gc) add("general_contractor", h.gc, "施工会社。出典はこの1件のみ");
      if (h.seller && !/サービス/.test(h.seller)) add("developer", h.seller, "旧分譲主");
      add("property_manager", h.manager, "管理会社（マンションナビ物件概要）");
    }
    if (!e.relations.length) delete out[cid];
  }
  writeFileSync(outFile, JSON.stringify(out, null, 1) + "\n");
  tot.cities++; tot.buildings += Object.keys(out).length; tot.relations += rel;
  console.error(`${city}：物件 ${items.size}（未照合 ${k}）→ 建物 ${Object.keys(out).length}棟・関係 ${rel}`);
}
await tiles.close();
writeFileSync(STATUS, JSON.stringify({ finished: true, tot, at: new Date().toISOString() }));
console.error("終わり", JSON.stringify(tot));
