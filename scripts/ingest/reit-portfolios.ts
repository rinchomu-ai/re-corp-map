/**
 * 大手 J-REIT の公式サイトの「物件一覧」ページから保有物件を取り出し、地図の建物と照合する（会社ごとの設定）
 *   npx tsx scripts/ingest/reit-portfolios.ts [--only=KDX]
 *
 * - robots.txt を守る。1サイト数ページ、1.5秒間隔。自動取得を拒否しているサイト（HTTP 403）は対象にしない
 * - 一覧表の見出しから「物件名」「所在地」の列を探す（会社ごとに列名を指定できる）
 * - 照合：①全国で同名の建物が1棟 ②同名が複数なら、所在地（市区町村）の中心から15km以内に1棟だけ
 *         ③どちらもなければ、所在地が番地まであるときだけ住所検索→その位置の建物（建物名が近いこと）
 * 出力: data/ingest/portfolio/reit-official.json（publish.ts が「公式サイトの物件一覧」として読む。すべて未検証）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, type HTMLElement } from "node-html-parser";
import { Geocoder, nameSimilarity, normName, TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "..", "..");
const UA = process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1";
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const NAME_INDEX = process.env.NAME_INDEX_FILE ?? join(ROOT, "../re-corp-map-work/out/osm-name-index.json");
const only = process.argv.find((a) => a.startsWith("--only="))?.split("=")[1];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ReitSite {
  key: string;
  /** 日本語版ウィキペディアの記事名（Wikidata ID の取得に使う） */
  article: string;
  urls: string[];
  /** Wikidata ID（自動探索で分かっている場合） */
  qid?: string;
  /** 公式サイトの地図が読む物件データ（物件名・所在地・座標）。あればこちらを優先する */
  mapXml?: string;
}

/** 会社ごとの設定（一覧ページの URL）。列は見出しから自動で探す */
export const SITES: ReitSite[] = [
  { key: "JRE", article: "ジャパンリアルエステイト投資法人", urls: ["https://www.j-re.co.jp/ja_cms/portfolio/list.html"], mapXml: "https://www.j-re.co.jp/ja_cms/portfolio/map.xml" },
  { key: "KDX", article: "KDX不動産投資法人", urls: ["https://www.kdx-reit.com/ja/portfolio/list.html"], mapXml: "https://www.kdx-reit.com/ja/portfolio/map.xml" },
  { key: "Prologis", article: "日本プロロジスリート投資法人", urls: ["https://www.prologis-reit.co.jp/ja/portfolio/list.html"], mapXml: "https://www.prologis-reit.co.jp/ja/portfolio/map.xml" },
  { key: "GLP", article: "GLP投資法人", urls: ["https://www.glpjreit.com/ja/portfolio/index.html"], mapXml: "https://www.glpjreit.com/ja/portfolio/map.xml" },
  { key: "ORIX", article: "オリックス不動産投資法人", urls: ["https://www.orixjreit.com/ja/portfolio/list.html"], mapXml: "https://www.orixjreit.com/ja/portfolio/map.xml" },
  { key: "DaiwaHouse", article: "大和ハウスリート投資法人", urls: ["https://www.daiwahouse-reit.co.jp/ja/portfolio/list.html"], mapXml: "https://www.daiwahouse-reit.co.jp/ja/portfolio/map.xml" },
  { key: "Invincible", article: "インヴィンシブル投資法人", urls: ["https://www.invincible-inv.co.jp/portfolio/list.html"] },
  { key: "ADR", article: "アドバンス・レジデンス投資法人", urls: ["https://www.adr-reit.com/portfolio/list/"] },
];

const NAME_COL = /^(物件名称?|名称|物件名|ビル名|建物名)/;
const ADDR_COL = /^(所在地|住所|所在)/;

/** セルの文字：並べ替え用の重複（「2016年9月2016年9月」）や英字の読み（「東京都大田区tokyoota」）を除く */
export function cellText(el: HTMLElement): string {
  let t = el.text.replace(/\s+/g, " ").trim();
  t = t.replace(/(?<=[^\x00-\x7f])[a-z]+$/, ""); // 末尾の英小文字の読み
  const half = t.length / 2;
  if (t.length % 2 === 0 && t.slice(0, half) === t.slice(half)) t = t.slice(0, half);
  return t.replace(/[（(]注\d*[)）]|※\d*/g, "").trim();
}

/** 一覧表から（物件名, 所在地）を取り出す。見出し行は「物件名」を含む行 */
export function extractRows(html: string, base = "https://example.invalid/"): { name: string; address: string | null; link: string | null }[] {
  const doc = parse(html);
  const out: { name: string; address: string | null; link: string | null }[] = [];
  /** 見出しの colspan を展開する（「地域区分」が3列にまたがる表などで列位置を合わせるため） */
  const expand = (tr: HTMLElement) =>
    tr.querySelectorAll("th,td").flatMap((c) => Array<string>(Math.max(1, Number(c.getAttribute("colspan")) || 1)).fill(c.text.replace(/\s+/g, "")));
  for (const table of doc.querySelectorAll("table")) {
    const rows = table.querySelectorAll("tr");
    let nameIdx = -1;
    let addrIdx = -1;
    let headerRow = -1;
    for (let i = 0; i < Math.min(rows.length, 4) && headerRow < 0; i++) {
      const cells = expand(rows[i]);
      const ni = cells.findIndex((c) => NAME_COL.test(c));
      if (ni >= 0) {
        headerRow = i;
        nameIdx = ni;
        addrIdx = cells.findIndex((c) => ADDR_COL.test(c));
      }
    }
    if (headerRow < 0) continue;
    const headLen = expand(rows[headerRow]).length;
    for (const tr of rows.slice(headerRow + 1)) {
      const cells = tr.querySelectorAll("th,td");
      // 見出しより列が少ない行（2段目の見出し・並べ替え行）は、右寄せでずれるので位置を合わせる
      if (cells.length < Math.max(nameIdx, addrIdx) + 1 || cells.length < headLen - 2) continue;
      const name = cellText(cells[nameIdx]);
      if (!name || name.length < 2 || /昇順|降順|合計|小計|^計$/.test(name)) continue;
      const address = addrIdx >= 0 && cells[addrIdx] ? cellText(cells[addrIdx]).replace(/\s+/g, "") || null : null;
      const href = cells[nameIdx].querySelector("a")?.getAttribute("href") ?? tr.querySelector("a")?.getAttribute("href");
      let link: string | null = null;
      try {
        link = href && !href.startsWith("#") && !/^javascript:/i.test(href) ? new URL(href, base).toString() : null;
      } catch {
        link = null;
      }
      if (!out.some((o) => o.name === name)) out.push({ name, address, link });
    }
  }
  return out;
}

/** 公式サイトの地図用データ（<item><title><address><position|place>緯度,経度,ズーム）を読む */
export function parseMapXml(xml: string): { name: string; address: string | null; lat: number; lng: number }[] {
  const out: { name: string; address: string | null; lat: number; lng: number }[] = [];
  const tag = (s: string, t: string) => new RegExp(`<${t}>\\s*(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?\\s*</${t}>`).exec(s)?.[1].trim() ?? null;
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const name = tag(m[1], "title");
    const pos = (tag(m[1], "position") ?? tag(m[1], "place"))?.split(",").map(Number);
    if (!name || !pos || !(pos[0] > 20 && pos[0] < 46 && pos[1] > 122 && pos[1] < 154)) continue;
    if (!out.some((o) => o.name === name)) out.push({ name, address: tag(m[1], "address"), lat: pos[0], lng: pos[1] });
  }
  return out;
}

export interface Ownership {
  /** 建物の所有形態（例「区分所有権」「所有権の共有」）。公式サイトの記載のまま */
  building: string | null;
  /** 土地の所有形態（例「所有権」「定期借地権の準共有（準共有持分23%）」） */
  land: string | null;
  /** 建物の持分（％）。記載から一意に読み取れるときだけ。補完・100%への調整はしない */
  building_share_pct: number | null;
  /** 持分を読み取った元の記載 */
  share_text: string | null;
}

const clean = (t: unknown) => (typeof t === "string" ? t.replace(/[（(]注\d*[)）]/g, "").replace(/\s+/g, " ").trim() || null : null);

/** 公式サイトの物件データ（detail-data.json の1件）から所有形態と建物の持分を読む */
export function ownershipOf(rec: Record<string, unknown>): Ownership | null {
  const building = clean(rec.ownership_building);
  const land = clean(rec.ownership_land);
  const sup = [rec.supplement, ...(Array.isArray(rec.supplements) ? rec.supplements : [])].map(clean).filter((x): x is string => !!x);
  let pct: number | null = null;
  let text: string | null = null;
  // ①「建物所有割合：31.345％」のような明記
  for (const t of [building ?? "", ...sup]) {
    const m = /建物(?:の)?(?:所有|持分)割合[:：\s]*([\d.]+)\s*[%％]/.exec(t);
    if (m) {
      pct = Number(m[1]);
      text = m[0];
      break;
    }
  }
  // ② 建物の所有形態の欄に持分が1つだけ書かれている（「共有持分25%」「100分の75」）
  if (pct === null && building) {
    const ps = [...building.matchAll(/持分[^\d%％]{0,6}([\d.]+)\s*[%％]/g)];
    const fr = [...building.matchAll(/([\d,]+)\s*分の\s*([\d,]+)/g)];
    if (ps.length === 1 && fr.length === 0) {
      pct = Number(ps[0][1]);
      text = ps[0][0];
    } else if (fr.length === 1 && ps.length === 0) {
      const den = Number(fr[0][1].replace(/,/g, ""));
      const num = Number(fr[0][2].replace(/,/g, ""));
      if (den > 0 && num <= den) {
        pct = Math.round((num / den) * 100000) / 1000;
        text = fr[0][0];
      }
    }
  }
  if (pct !== null && !(pct > 0 && pct <= 100)) pct = null;
  if (!building && !land && pct === null) return null;
  return { building, land, building_share_pct: pct, share_text: text };
}

/** 物件詳細ページから所在地（住居表示を優先）を取り出す */
export function detailAddress(html: string): string | null {
  const doc = parse(html);
  const found: { label: string; value: string }[] = [];
  for (const el of doc.querySelectorAll("th,dt")) {
    const label = el.text.replace(/\s+/g, "");
    if (!/^(所在地|住所|住居表示|所在)/.test(label) || label.length > 20) continue;
    const value = el.nextElementSibling?.text.replace(/\s+/g, "").replace(/[（(][^）)]*[)）]/g, "").trim();
    if (value && /[都道府県市区町村]/.test(value) && value.length < 80) found.push({ label, value });
  }
  const pick = found.find((f) => /住居表示/.test(f.label)) ?? found.find((f) => /\d/.test(f.value.normalize("NFKC"))) ?? found[0];
  return pick ? pick.value.split(/[、,／/]/)[0] : null;
}

async function allowed(url: string): Promise<boolean> {
  const u = new URL(url);
  try {
    const res = await fetch(`${u.origin}/robots.txt`, { headers: { "User-Agent": UA } });
    if (!res.ok) return true;
    const txt = await res.text();
    let applies = false;
    for (const line of txt.split(/\r?\n/)) {
      const [k, ...v] = line.split(":");
      const val = v.join(":").trim();
      if (/^user-agent$/i.test(k.trim())) applies = val === "*";
      else if (applies && /^disallow$/i.test(k.trim()) && val && u.pathname.startsWith(val)) return false;
    }
  } catch {
    /* robots.txt が取れないときは許可とみなす */
  }
  return true;
}

async function qidOf(article: string): Promise<string | null> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(`https://ja.wikipedia.org/w/api.php?format=json&formatversion=2&action=query&prop=pageprops&ppprop=wikibase_item&redirects=1&titles=${encodeURIComponent(article)}`, { headers: { "User-Agent": UA } });
      if (res.ok) return (await res.json()).query.pages[0]?.pageprops?.wikibase_item ?? null;
    } catch {
      /* 再試行 */
    }
    await sleep(attempt * 15000);
  }
  return null;
}

/** 記事の情報欄・外部リンクから公式サイトの URL を取る（Wikidata に公式サイトがない会社用） */
export function officialSiteFromWikitext(w: string): string | null {
  const m =
    /\|\s*(?:外部リンク|ウェブサイト|公式サイト|URL|url|website)\s*=\s*(?:\{\{\s*(?:URL|Official website|公式ウェブサイト)\s*\|\s*)?\[?(https?:\/\/[^\s\]|}<]+)/.exec(w) ??
    /\{\{\s*(?:Official website|公式ウェブサイト|URL)\s*\|\s*(https?:\/\/[^\s|}]+)/i.exec(w) ??
    /==\s*外部リンク\s*==[\s\S]*?\[(https?:\/\/[^\s\]]+)/.exec(w);
  return m?.[1] ?? null;
}

// ---------- 残りの J-REIT：公式サイトを自動で見つけ、よくある置き場所を順に試す ----------
const MAP_PATHS = ["/ja/portfolio/map.xml", "/portfolio/map.xml", "/ja_cms/portfolio/map.xml", "/jp/portfolio/map.xml"];
const LIST_PATHS = ["/ja/portfolio/list.html", "/portfolio/list.html", "/portfolio/list/", "/jp/portfolio/list.html", "/ja/portfolio/index.html", "/portfolio/index.html", "/portfolio/", "/ja/portfolio/"];

/** 題名が「〜投資法人」の記事 → Wikidata の公式サイト（P856） */
export async function discoverReits(): Promise<{ article: string; qid: string; site: string }[]> {
  const titles = new Set<string>();
  for (const q of ["intitle:投資法人", "投資法人 リート", "投資法人 東京証券取引所", "投資法人 不動産投資信託"]) {
    const j = await (await fetch(`https://ja.wikipedia.org/w/api.php?format=json&formatversion=2&action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=500&srnamespace=0`, { headers: { "User-Agent": UA } })).json();
    for (const x of j.query.search as { title: string }[]) if (/投資法人$/.test(x.title)) titles.add(x.title);
    await sleep(1000);
  }
  const list = [...titles];
  const qids = new Map<string, string>();
  for (let i = 0; i < list.length; i += 50) {
    const j = await (await fetch(`https://ja.wikipedia.org/w/api.php?format=json&formatversion=2&action=query&prop=pageprops&ppprop=wikibase_item&redirects=1&titles=${encodeURIComponent(list.slice(i, i + 50).join("|"))}`, { headers: { "User-Agent": UA } })).json();
    for (const p of j.query.pages as { title: string; pageprops?: { wikibase_item?: string } }[]) if (p.pageprops?.wikibase_item) qids.set(p.pageprops.wikibase_item, p.title);
    await sleep(1000);
  }
  const ids = [...qids.keys()];
  const out: { article: string; qid: string; site: string }[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    try {
      const j = (await (await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims&ids=${ids.slice(i, i + 50).join("|")}`, { headers: { "User-Agent": UA } })).json()) as {
        entities: Record<string, { claims?: { P856?: { mainsnak?: { datavalue?: { value?: string } } }[] } }>;
      };
      for (const [q, e] of Object.entries(j.entities)) {
        const v = e.claims?.P856?.[0]?.mainsnak?.datavalue?.value;
        if (v) out.push({ article: qids.get(q)!, qid: q, site: v });
      }
    } catch (e) {
      console.error(`Wikidata の取得に失敗: ${e}`);
    }
    await sleep(2000);
  }
  // Wikidata に公式サイトがない会社は、記事の情報欄・外部リンクから
  const missing = ids.filter((q) => !out.some((o) => o.qid === q));
  for (let i = 0; i < missing.length; i += 20) {
    const titles20 = missing.slice(i, i + 20).map((q) => qids.get(q)!);
    try {
      const res = await fetch("https://ja.wikipedia.org/w/api.php", {
        method: "POST",
        headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" },
        body: `format=json&formatversion=2&action=query&prop=revisions&rvprop=content&rvslots=main&titles=${encodeURIComponent(titles20.join("|"))}`,
      });
      if (res.ok)
        for (const p of (await res.json()).query.pages as { title: string; revisions?: { slots: { main: { content: string } } }[] }[]) {
          const site = officialSiteFromWikitext(p.revisions?.[0]?.slots.main.content ?? "");
          const q = missing.find((x) => qids.get(x) === p.title);
          if (site && q) out.push({ article: p.title, qid: q, site });
        }
    } catch (e) {
      console.error(`記事の取得に失敗: ${e}`);
    }
    await sleep(2000);
  }
  return out;
}

/** 公式サイトで、物件データの置き場所を探す（見つからなければ null） */
async function probe(site: string): Promise<{ mapXml?: string; urls: string[]; status: string } | null> {
  let origin: string;
  try {
    origin = new URL(site).origin;
  } catch {
    return null;
  }
  // https を優先し、つながらなければ元の http で試す
  for (const o of [...new Set([origin.replace(/^http:/, "https:"), origin])]) {
    try {
      await fetch(o + "/", { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) });
      origin = o;
      break;
    } catch {
      /* 次の候補 */
    }
  }
  let status = "物件一覧が見つからない";
  for (const p of MAP_PATHS) {
    const u = origin + p;
    if (!(await allowed(u))) continue;
    try {
      const res = await fetch(u, { headers: { "User-Agent": UA } });
      if (res.status === 403) return { urls: [], status: "HTTP 403（自動取得を拒否）" };
      if (res.ok && parseMapXml(await res.text()).length >= 3) return { mapXml: u, urls: [origin + "/"], status: "ok" };
    } catch {
      status = "サイトに接続できない";
    }
    await sleep(1200);
  }
  for (const p of LIST_PATHS) {
    const u = origin + p;
    if (!(await allowed(u))) continue;
    try {
      const res = await fetch(u, { headers: { "User-Agent": UA } });
      if (res.ok && extractRows(await res.text(), u).length >= 3) return { urls: [u], status: "ok" };
    } catch {
      status = "サイトに接続できない";
    }
    await sleep(1200);
  }
  return { urls: [], status };
}

const dist = (a: [number, number], b: [number, number]) => {
  const k = Math.cos((a[1] * Math.PI) / 180);
  return Math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * 111;
};

async function main() {
  let sites: (ReitSite & { status?: string })[] = [...SITES];
  if (!only) {
    // 設定済み以外の J-REIT は自動で探す（自動取得を拒否しているサイトは対象にしない）
    const known = new Set(SITES.map((s) => s.article));
    for (const r of await discoverReits()) {
      if (known.has(r.article) || /日本ビルファンド|日本都市ファンド/.test(r.article)) continue;
      known.add(r.article);
      const p = await probe(r.site);
      console.error(`探索 ${r.article}: ${p?.status ?? "公式サイトのURLが不正"}`);
      sites.push({ key: r.article, article: r.article, qid: r.qid, urls: p?.urls ?? [], mapXml: p?.mapXml, status: p?.status ?? "公式サイトのURLが不正" });
    }
  } else sites = SITES.filter((s) => s.key === only);
  const nameIndex: Map<string, { cid: string; lng: number; lat: number }[]> = existsSync(NAME_INDEX) ? new Map(Object.entries(JSON.parse(readFileSync(NAME_INDEX, "utf8")))) : new Map();
  const geo = new Geocoder(join(ROOT, "data/ingest/geocode-cache.json"));
  const tiles = existsSync(TILES) ? await TileLocator.open(TILES) : null;
  const candidates: unknown[] = [];
  const perSite: { key: string; company: string; status: string; properties: number; matched: number }[] = [];

  for (const s of sites) {
    const qid = s.qid ?? (await qidOf(s.article));
    const rows: { name: string; address: string | null; link: string | null; url: string; pos?: [number, number]; ownership?: Ownership | null }[] = [];
    let status = s.status ?? "ok";
    if (s.mapXml && (await allowed(s.mapXml))) {
      const res = await fetch(s.mapXml, { headers: { "User-Agent": UA } });
      if (res.ok) for (const x of parseMapXml(await res.text())) rows.push({ name: x.name, address: x.address, link: null, url: s.urls[0], pos: [x.lng, x.lat] });
      await sleep(1500);
      // 同じ場所の物件データ（detail-data.json）から所有形態・持分を読む
      const dd = s.mapXml.replace(/map.xml$/, "detail-data.json");
      if (rows.length && (await allowed(dd))) {
        try {
          const r2 = await fetch(dd, { headers: { "User-Agent": UA } });
          if (r2.ok) {
            const recs = Object.values((await r2.json()) as Record<string, Record<string, unknown>>);
            for (const row of rows) {
              const rec = recs.find((x) => typeof x?.name === "string" && normName(x.name as string) === normName(row.name));
              if (rec) row.ownership = ownershipOf(rec);
            }
          }
        } catch {
          /* 物件データがなければ所有形態なし */
        }
        await sleep(1500);
      }
    }
    for (const url of rows.length ? [] : s.urls) {
      if (!(await allowed(url))) {
        status = "robots.txt で禁止";
        continue;
      }
      const res = await fetch(url, { headers: { "User-Agent": UA } });
      if (!res.ok) {
        status = `HTTP ${res.status}`;
        continue;
      }
      for (const r of extractRows(await res.text(), url)) if (!rows.some((x) => x.name === r.name)) rows.push({ ...r, url });
      await sleep(1500);
    }
    let matched = 0;
    for (const r of rows) {
      const flags = ["REITの保有は信託受益権・共有持分の場合あり（持分比率は未取得）"];
      let cid: string | null = null;
      let pt: [number, number] | null = null;
      let osmName: string | null = null;
      // 底地（土地だけの保有）は建物の所有ではないので、建物には対応付けない（関係の対象を混同しない）
      const landOnly = /底地/.test(r.name);
      if (landOnly) flags.push("土地（底地）のみの保有。建物の所有者ではないため建物に対応付けない");
      // ⓪ 公式サイトの座標 → その位置の建物（名前が近い／名前のない大きめの建物）
      if (r.pos && tiles && !landOnly) {
        const b = await tiles.at(r.pos[0], r.pos[1], 0);
        if (b && b.name && nameSimilarity(r.name, b.name) >= 0.5) {
          cid = b.cid;
          pt = r.pos;
          osmName = b.name;
          flags.push("公式サイトの地図の座標と建物名で照合");
        } else if (b && !b.name && ((b.levels ?? 0) >= 3 || (b.height ?? 0) >= 10 || /^(commercial|office|retail|hotel|industrial|warehouse|apartments)$/.test(b.building ?? ""))) {
          cid = b.cid;
          pt = r.pos;
          flags.push("公式サイトの地図の座標の位置にある建物（地図の建物に名前がなく、名前で確認できず）");
        }
      }
      const hits = cid || landOnly ? [] : (nameIndex.get(normName(r.name.replace(/\s*[（(].*$/, ""))) ?? []);
      if (hits.length === 1) {
        cid = hits[0].cid;
        pt = [hits[0].lng, hits[0].lat];
        osmName = r.name;
        flags.push("建物名だけで照合（同名の建物は全国に1棟）");
      } else if (hits.length > 1 && r.address) {
        const c = await geo.locate(r.address);
        const near = c ? hits.filter((h) => dist([h.lng, h.lat], c) < 15) : [];
        if (near.length === 1) {
          cid = near[0].cid;
          pt = [near[0].lng, near[0].lat];
          osmName = r.name;
          flags.push("建物名と所在地（市区町村）で照合");
        }
      }
      // 番地まである所在地（一覧になければ物件詳細ページ）→ 住所検索の位置の建物
      let full = r.address && /\d/.test(r.address.normalize("NFKC")) ? r.address : null;
      if (!cid && !landOnly && !full && r.link && new URL(r.link).origin === new URL(r.url).origin && (await allowed(r.link))) {
        try {
          const res = await fetch(r.link, { headers: { "User-Agent": UA } });
          if (res.ok) full = detailAddress(await res.text());
        } catch {
          /* 詳細ページが取れないときは照合しない */
        }
        await sleep(1500);
      }
      if (!cid && !landOnly && full && /\d/.test(full.normalize("NFKC")) && tiles) {
        const c = await geo.locate(full);
        const b = c ? await tiles.at(c[0], c[1], 0) : null;
        if (b && b.name && nameSimilarity(r.name, b.name) >= 0.6) {
          cid = b.cid;
          pt = c;
          osmName = b.name;
          flags.push("所在地の住所検索と建物名で照合");
        } else if (b && !b.name && ((b.levels ?? 0) >= 3 || (b.height ?? 0) >= 10 || /^(commercial|office|retail|hotel|industrial|warehouse|apartments)$/.test(b.building ?? ""))) {
          cid = b.cid;
          pt = c;
          flags.push("所在地の住所検索の位置にある建物（地図の建物に名前がなく、名前で確認できず。隣の建物の可能性あり）");
        }
      }
      if (full) r.address = full;
      if (cid) matched++;
      candidates.push({
        company_qid: qid ?? `reit:${s.article}`,
        company: s.article,
        kind: "reit",
        property_name: r.name,
        address: r.address,
        source_url: r.url,
        fetched_at: new Date().toISOString(),
        lng: pt?.[0] ?? null,
        lat: pt?.[1] ?? null,
        osm_cid: cid,
        osm_name: osmName,
        review_flags: cid ? flags : [...flags, "地図の建物と照合できず"],
        ownership: r.ownership ?? null,
      });
    }
    perSite.push({ key: s.key, company: s.article, status, properties: rows.length, matched });
    console.error(`${s.key}: ${status} 物件 ${rows.length}件、照合 ${matched}件`);
  }
  geo.save();
  await tiles?.close();
  mkdirSync(join(ROOT, "data/ingest/portfolio"), { recursive: true });
  writeFileSync(
    join(ROOT, "data/ingest/portfolio/reit-official.json"),
    JSON.stringify({ updated_at: new Date().toISOString(), note: "大手J-REITの公式サイトの物件一覧（物件名・所在地のみ）。すべて未検証", per_site: perSite, candidates }, null, 1) + "\n",
  );
  console.log(perSite);
}

if (process.argv[1]?.endsWith("reit-portfolios.ts")) main();
