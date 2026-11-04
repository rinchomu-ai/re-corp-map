/**
 * 不動産会社・J-REIT の公式サイトを1社ずつ巡回し、物件一覧（物件名・所在地）を集める
 *   npx tsx scripts/ingest/crawl-portfolios.ts [--limit=N] [--only=Q123]
 *
 * 1. Wikidata から日本の不動産会社・投資法人と公式サイト（P856）を列挙
 * 2. robots.txt を守り、1サイトあたり 1.2秒に1回・最大60ページで巡回
 *    「ポートフォリオ」「物件一覧」等のリンクをたどり、その配下の物件詳細ページも見る
 * 3. 表から「物件名」「所在地」を取り出す（一覧表・物件詳細の項目表の両方）
 * 4. 住所 → 座標 → 全国タイルの建物 で照合し、関係「候補」として保存（すべて未検証）
 *
 * 出力: data/ingest/portfolio/records.json（取り出した物件）, relationship-candidates.json（建物照合後）
 * AI は使わない（トークン消費なし）。サイトの構造によっては取れない会社がある。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, type HTMLElement } from "node-html-parser";
import { qid, sparql } from "../lib/wikidata";
import { Geocoder, nameSimilarity, normName, TileLocator } from "../lib/locate";
import { readXlsx } from "../lib/xlsx";

const ROOT = join(import.meta.dirname, "..", "..");
const OUT = join(ROOT, "data/ingest/portfolio");
const UA = process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1";
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1];
const MAX_PAGES = 80;
const DELAY_MS = 1200;

const LINK_WORDS = /ポートフォリオ|物件一覧|保有物件|運用資産|運用物件|物件紹介|物件情報|ビル一覧|オフィスビル|物件検索|portfolio|properties|property-list|asset/i;
const NAME_HEAD = /^(物件名称?|名称|物件|ビル名|建物名称?|property ?name)$/i;
const COMPANY_KEYS = /代表者|設立|資本金|本店|商号|執行役員|資産運用会社|会社名|事業内容|従業員|決算期/;
const SKIP_PATH = /\/(about|company|profile|corporate|ir\/news|news|recruit|privacy|sitemap)(\/|\.|$)/i;
const NAME_HEAD_LOOSE = /^(物件名称?|名称|ビル名|建物名称?|property ?name)/i;
const PREF = /(東京都|北海道|(?:京都|大阪)府|(?:青森|岩手|宮城|秋田|山形|福島|茨城|栃木|群馬|埼玉|千葉|神奈川|新潟|富山|石川|福井|山梨|長野|岐阜|静岡|愛知|三重|滋賀|兵庫|奈良|和歌山|鳥取|島根|岡山|広島|山口|徳島|香川|愛媛|高知|福岡|佐賀|長崎|熊本|大分|宮崎|鹿児島|沖縄)県|(?:札幌|仙台|さいたま|千葉|横浜|川崎|相模原|新潟|静岡|浜松|名古屋|京都|大阪|堺|神戸|岡山|広島|北九州|福岡|熊本)市)/;

/** 「2新宿三井ビルディング東京都新宿区都心５区」→「新宿三井ビルディング」 */
export function splitNameCell(cell: string): string {
  let s = cell.replace(/^[\d\s.・※*\-]+/, "").replace(/\s*[（(].*?[)）]\s*$/, "");
  const m = PREF.exec(s);
  if (m && m.index >= 3) s = s.slice(0, m.index);
  return s.trim();
}
const ADDR_HEAD = /^(所在地|住所|所在|所在地（住居表示）|住居表示|location|address)/i;

interface Company {
  qid: string;
  name: string;
  site: string;
  kind: "reit" | "real_estate";
}
export interface PropertyRecord {
  company_qid: string;
  company: string;
  kind: Company["kind"];
  property_name: string;
  address: string | null;
  source_url: string;
  fetched_at: string;
}

// ---------- 対象会社 ----------
/**
 * 対象会社：
 *  (1) 日本語版ウィキペディアで題名が「〜投資法人」の記事（J-REIT・私募REIT）
 *  (2) 不動産業と判定済みの会社（data/ingest/company-industry.json）
 * それぞれ Wikidata の公式サイト（P856）を使う。
 */
async function targets(): Promise<Company[]> {
  const api = (q: string) =>
    fetch(`https://ja.wikipedia.org/w/api.php?format=json&formatversion=2&${q}`, { headers: { "User-Agent": UA } }).then((r) => r.json());
  const search = await api(`action=query&list=search&srsearch=${encodeURIComponent("intitle:投資法人")}&srlimit=500`);
  const titles: string[] = search.query.search.map((x: { title: string }) => x.title).filter((t: string) => /投資法人$/.test(t));
  const reitQids = new Set<string>();
  for (let i = 0; i < titles.length; i += 40) {
    const pp = await api(`action=query&prop=pageprops&ppprop=wikibase_item&redirects=1&titles=${encodeURIComponent(titles.slice(i, i + 40).join("|"))}`);
    for (const pg of pp.query.pages) if (pg.pageprops?.wikibase_item) reitQids.add(pg.pageprops.wikibase_item);
  }
  const indPath = join(ROOT, "data/ingest/company-industry.json");
  const reQids = existsSync(indPath) ? Object.keys(JSON.parse(readFileSync(indPath, "utf8")).real_estate as object) : [];
  const all = [...new Set([...reitQids, ...reQids])];
  const rows = await sparql(`
SELECT ?c ?cLabel ?site WHERE {
  VALUES ?c { ${all.map((q) => `wd:${q}`).join(" ")} }
  ?c wdt:P856 ?site .
  FILTER NOT EXISTS { ?c wdt:P576 [] }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "ja,en". }
}`);
  const m = new Map<string, Company>();
  for (const r of rows) {
    const q = qid(r.c?.value);
    if (m.has(q)) continue;
    const name = r.cLabel?.value ?? q;
    m.set(q, { qid: q, name, site: r.site!.value, kind: reitQids.has(q) || /投資法人/.test(name) ? "reit" : "real_estate" });
  }
  return [...m.values()].sort((a, b) => Number(b.kind === "reit") - Number(a.kind === "reit"));
}

// ---------- 取得（robots.txt・間隔） ----------
const robotsCache = new Map<string, string[]>();
async function allowed(url: URL): Promise<boolean> {
  if (!robotsCache.has(url.host)) {
    const dis: string[] = [];
    try {
      const r = await fetch(`${url.protocol}//${url.host}/robots.txt`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10_000) });
      if (r.ok) {
        let applies = false;
        for (const line of (await r.text()).split(/\r?\n/)) {
          const [k, ...v] = line.split(":");
          const key = k.trim().toLowerCase();
          const val = v.join(":").trim();
          if (key === "user-agent") applies = val === "*" || /re-corp-map/i.test(val);
          else if (applies && key === "disallow" && val) dis.push(val);
        }
      }
    } catch {
      /* robots.txt が取れない場合は制限なしとみなす */
    }
    robotsCache.set(url.host, dis);
  }
  return !robotsCache.get(url.host)!.some((d) => url.pathname.startsWith(d.replace(/\*.*$/, "")));
}

let lastFetch = 0;
async function get(url: URL): Promise<string | null> {
  if (!(await allowed(url))) return null;
  const wait = lastFetch + DELAY_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastFetch = Date.now();
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ja" }, redirect: "follow", signal: AbortSignal.timeout(15_000) });
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("html")) return null;
    const buf = new Uint8Array(await r.arrayBuffer());
    const head = new TextDecoder("latin1").decode(buf.slice(0, 2000));
    const enc = /charset=["']?(shift_jis|sjis|x-sjis|euc-jp)/i.exec(head)?.[1]?.toLowerCase();
    return new TextDecoder(enc?.includes("euc") ? "euc-jp" : enc ? "shift_jis" : "utf-8").decode(buf);
  } catch {
    return null;
  }
}

/** Excel 等のバイナリ取得（10MB まで） */
async function getBinary(url: URL): Promise<Buffer | null> {
  if (!(await allowed(url))) return null;
  const wait = lastFetch + DELAY_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastFetch = Date.now();
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow", signal: AbortSignal.timeout(30_000) });
    if (!r.ok || Number(r.headers.get("content-length") ?? 0) > 10e6) return null;
    const b = Buffer.from(await r.arrayBuffer());
    return b.length > 10e6 ? null : b;
  } catch {
    return null;
  }
}

// ---------- 表の読み取り ----------
const text = (e: HTMLElement) => e.text.replace(/\s+/g, " ").trim();

export function extractFromHtml(html: string): { name: string; address: string | null }[] {
  const doc = parse(html);
  return extractFromTables(doc.querySelectorAll("table").map((table) => table.querySelectorAll("tr").map((tr) => tr.querySelectorAll("th,td").map(text))));
}

/** 表（行×セル）の集まりから物件名・所在地を取り出す。HTML の表と Excel のシートで共通 */
export function extractFromTables(tables: string[][][]): { name: string; address: string | null }[] {
  const out: { name: string; address: string | null }[] = [];
  for (const rows of tables) {
    // (a) 一覧表：見出し行に「物件名」「所在地」
    const hi = rows.findIndex((r) => r.some((c) => NAME_HEAD.test(c)) && r.some((c) => ADDR_HEAD.test(c)));
    if (hi >= 0) {
      const ni = rows[hi].findIndex((c) => NAME_HEAD.test(c));
      const ai = rows[hi].findIndex((c) => ADDR_HEAD.test(c));
      for (const r of rows.slice(hi + 1)) if (r.length === rows[hi].length && r[ni] && r[ai]) out.push({ name: r[ni], address: r[ai] });
      continue;
    }
    // (c) 物件名だけの一覧表、または「物件名 所在地」が1マスにまとまった一覧表
    //     （例：「新宿三井ビルディング東京都新宿区」）。名前を取り出し、後で地図の建物名と照合する
    const hn = rows.findIndex((r) => r.some((c) => NAME_HEAD_LOOSE.test(c)) && r.length >= 3);
    if (hn >= 0 && rows.length - hn > 3) {
      const ni = rows[hn].findIndex((c) => NAME_HEAD_LOOSE.test(c));
      for (const r of rows.slice(hn + 1)) {
        const nm = splitNameCell(r[ni] ?? "");
        if (nm && nm.length >= 3 && !/合計|小計|計$|^total/i.test(nm)) out.push({ name: nm, address: null });
      }
      continue;
    }
    // (b) 物件詳細の項目表：「物件名 | 〇〇」「所在地 | 〇〇」の2列。物件名の項目が必須
    const kv = new Map(rows.filter((r) => r.length >= 2).map((r) => [r[0], r[1]]));
    // 会社概要（本店所在地など）の表は除外
    if ([...kv.keys()].some((k) => COMPANY_KEYS.test(k))) continue;
    const nk = [...kv.keys()].find((k) => NAME_HEAD.test(k));
    const ak = [...kv.keys()].find((k) => ADDR_HEAD.test(k));
    if (nk && ak) out.push({ name: kv.get(nk)!, address: kv.get(ak)! });
  }
  // 住所らしくないもの・長すぎる名前は除外
  return out.filter(
    (r) => r.name.length <= 60 && (r.address === null || (/[都道府県市区町村]/.test(r.address) && /\d|[一二三四五六七八九十]/.test(r.address))),
  );
}

export function candidateLinks(html: string, base: URL, scopePrefix: string | null): URL[] {
  const doc = parse(html);
  const urls: URL[] = [];
  for (const a of doc.querySelectorAll("a[href]")) {
    let u: URL;
    try {
      u = new URL(a.getAttribute("href")!, base);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol) || u.host.replace(/^www\./, "") !== base.host.replace(/^www\./, "")) continue;
    if (/\.(pdf|xls|zip|jpg|png)$/i.test(u.pathname) || SKIP_PATH.test(u.pathname)) continue;
    u.hash = "";
    // Excel は物件一覧らしいものだけ（リンク文字かファイル名に「物件」「ポートフォリオ」等）
    if (/\.xlsx$/i.test(u.pathname) && !(LINK_WORDS.test(text(a)) || /物件|portfolio|property|list/i.test(decodeURIComponent(u.pathname)))) continue;
    const hit = LINK_WORDS.test(text(a)) || LINK_WORDS.test(u.pathname);
    const inScope = scopePrefix !== null && u.pathname.startsWith(scopePrefix) && u.pathname !== scopePrefix;
    if (hit || inScope) urls.push(u);
  }
  return urls;
}

async function crawl(c: Company): Promise<PropertyRecord[]> {
  let start: URL;
  try {
    start = new URL(c.site);
  } catch {
    return [];
  }
  const seen = new Set<string>();
  const queue: { url: URL; scope: string | null; depth: number }[] = [{ url: start, scope: null, depth: 0 }];
  const recs: PropertyRecord[] = [];
  const now = new Date().toISOString();
  while (queue.length && seen.size < MAX_PAGES) {
    const { url, scope, depth } = queue.shift()!;
    const key = url.href.replace(/\/$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    if (/\.xlsx$/i.test(url.pathname)) {
      const bin = await getBinary(url);
      if (process.env.CRAWL_DEBUG) console.error(`    ${bin ? "XL " : "-- "}${url.href}`);
      if (!bin) continue;
      try {
        for (const r of extractFromTables(readXlsx(bin)))
          recs.push({ company_qid: c.qid, company: c.name, kind: c.kind, property_name: r.name, address: r.address, source_url: url.href, fetched_at: now });
      } catch {
        /* 壊れた・想定外のファイルは飛ばす */
      }
      continue;
    }
    const html = await get(url);
    if (process.env.CRAWL_DEBUG) console.error(`    ${html ? "OK " : "-- "}${url.href}`);
    if (!html) continue;
    for (const r of extractFromHtml(html))
      recs.push({ company_qid: c.qid, company: c.name, kind: c.kind, property_name: r.name, address: r.address, source_url: url.href, fetched_at: now });
    if (depth >= 3) continue;
    const isPortfolioPage = depth > 0 && LINK_WORDS.test(url.pathname + " " + html.slice(0, 3000));
    const nextScope = scope ?? (isPortfolioPage ? url.pathname.replace(/[^/]*$/, "") : null);
    for (const u of candidateLinks(html, url, nextScope)) {
      const item = { url: u, scope: nextScope, depth: depth + 1 };
      // 物件一覧・物件詳細らしいリンクを優先（限られたページ数で物件にたどり着くため）
      if (LINK_WORDS.test(u.pathname + u.search) || /detail|[?&]id=|\/\d{2,}/.test(u.pathname + u.search)) queue.unshift(item);
      else queue.push(item);
    }
  }
  // 同じ物件の重複（一覧と詳細の両方で取れた等）をまとめる
  const uniq = new Map<string, PropertyRecord>();
  for (const r of recs) {
    const k = `${r.property_name}|${r.address}`;
    if (!uniq.has(k)) uniq.set(k, r);
  }
  console.error(`  ${c.name}: ${seen.size}ページ, 物件 ${uniq.size}件`);
  return [...uniq.values()];
}

/** 全国の建物名索引（scripts/tiles/name-index.ts で生成）。正規化名 → 建物 */
function loadNameIndex(): Map<string, { cid: string; lng: number; lat: number }[]> | null {
  const f = process.env.NAME_INDEX_FILE ?? join(ROOT, "../re-corp-map-work/out/osm-name-index.json");
  if (!existsSync(f)) return null;
  return new Map(Object.entries(JSON.parse(readFileSync(f, "utf8"))));
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  let list = await targets();
  if (arg("only")) list = list.filter((c) => c.qid === arg("only") || c.name.includes(decodeURIComponent(arg("only")!)));
  if (arg("limit")) list = list.slice(0, Number(arg("limit")));
  console.error(`対象会社 ${list.length}社（REIT ${list.filter((c) => c.kind === "reit").length}）`);

  const records: PropertyRecord[] = [];
  const perCompany: { qid: string; name: string; site: string; properties: number }[] = [];
  for (const c of list) {
    const r = await crawl(c);
    records.push(...r);
    perCompany.push({ qid: c.qid, name: c.name, site: c.site, properties: r.length });
    writeFileSync(join(OUT, "records.json"), JSON.stringify({ updated_at: new Date().toISOString(), per_company: perCompany, records }, null, 1) + "\n");
  }

  // ---------- 建物照合 ----------
  const geo = new Geocoder(join(ROOT, "data/ingest/geocode-cache.json"));
  const tiles = existsSync(TILES) ? await TileLocator.open(TILES) : null;
  const cands = [];
  const names = loadNameIndex();
  for (const r of records) {
    const flags: string[] = [];
    let pt: [number, number] | null = null;
    let b: { cid: string; name: string | null; exact: boolean } | null = null;
    let sim = 0;
    if (r.address) {
      pt = await geo.locate(r.address);
      b = pt && tiles ? await tiles.at(pt[0], pt[1]) : null;
      sim = b ? nameSimilarity(r.property_name, b.name) : 0;
      if (!pt) flags.push("住所から位置を特定できず");
      else if (!b) flags.push("位置に地図の建物がない");
      else {
        if (!b.exact) flags.push("住所の位置が建物の外（近くの建物に対応付け）");
        if (b.name && sim < 0.5) flags.push(`建物名が一致しない（地図：${b.name}）`);
        if (!b.name) flags.push("地図の建物に名前がなく、名前で照合できない");
      }
    } else {
      // 所在地がない一覧：全国の建物名と完全一致し、同名が1棟だけのときに限り対応付け
      const hit = names?.get(normName(r.property_name));
      if (hit && hit.length === 1) {
        b = { cid: hit[0].cid, name: r.property_name, exact: true };
        pt = [hit[0].lng, hit[0].lat];
        sim = 1;
        flags.push("所在地なし：建物名の完全一致のみで照合（同名の別建物の可能性）");
      } else flags.push(hit ? `同名の建物が${hit.length}棟あり特定できず` : "所在地がなく、同名の建物も地図にない");
    }
    if (r.kind === "reit") flags.push("REITの保有は信託受益権・共有持分の場合あり（持分比率は未取得）");
    cands.push({ ...r, lng: pt?.[0] ?? null, lat: pt?.[1] ?? null, osm_cid: b?.cid ?? null, osm_name: b?.name ?? null, name_similarity: Math.round(sim * 100) / 100, review_flags: flags });
  }
  geo.save();
  await tiles?.close();
  const matched = cands.filter((c) => c.osm_cid);
  writeFileSync(
    join(OUT, "relationship-candidates.json"),
    JSON.stringify({ updated_at: new Date().toISOString(), note: "公式サイトから自動取得した物件一覧（未検証）", candidates: cands }) + "\n",
  );
  console.log({
    companies: list.length,
    companies_with_properties: perCompany.filter((p) => p.properties).length,
    properties: records.length,
    geocoded: cands.filter((c) => c.lng !== null).length,
    matched_building: matched.length,
    matched_with_name_agreement: matched.filter((c) => c.name_similarity >= 0.5).length,
  });
}

if (process.argv[1]?.endsWith("crawl-portfolios.ts")) main();
