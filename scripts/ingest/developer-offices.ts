/**
 * 大手デベロッパーの公式「賃貸オフィス」サイトから、各社のオフィスビル一覧（ポートフォリオ）を集める
 *   npx tsx scripts/ingest/developer-offices.ts [--only=住友不動産]
 *
 * - 対象：三菱地所（office.mec.co.jp）、住友不動産（office.sumitomo-rd.co.jp）、
 *         野村不動産（officenomura.jp・pmo-web.com）
 *   三井不動産・東急不動産・森ビルは一覧が画面上のプログラムで作られており、ここでは読めない（建物名のブランド規則で補う）
 * - robots.txt を守り 1.2秒間隔。ビルのページの題名から建物名、本文から所在地（番地まで）・地図の座標を読む
 * - 照合：座標（あれば）または所在地の住所検索 → その位置の建物（名前が近い／名前のない大きめの建物）
 *         → だめなら全国で同名の建物が1棟だけのとき
 * 出力: data/ingest/developer-offices/buildings.json（publish.ts が読む。すべて未検証）
 * 役割は「運営（自社の賃貸オフィス一覧に掲載）」。所有者とは限らない（共有・SPC 保有・マスターリース等）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "node-html-parser";
import { Geocoder, nameSimilarity, normName, TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "..", "..");
const UA = process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1";
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const NAME_INDEX = process.env.NAME_INDEX_FILE ?? join(ROOT, "../re-corp-map-work/out/osm-name-index.json");
const only = process.argv.find((a) => a.startsWith("--only="))?.split("=")[1];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
    await sleep(1200);
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}
const disallowCache = new Map<string, string[]>();
async function allowed(url: string): Promise<boolean> {
  const u = new URL(url);
  if (!disallowCache.has(u.origin)) {
    const txt = (await get(`${u.origin}/robots.txt`)) ?? "";
    const dis: string[] = [];
    let applies = false;
    for (const line of txt.split(/\r?\n/)) {
      const [k, ...v] = line.split(":");
      const val = v.join(":").trim();
      if (/^user-agent$/i.test(k.trim())) applies = val === "*";
      else if (applies && /^disallow$/i.test(k.trim()) && val) dis.push(val);
    }
    disallowCache.set(u.origin, dis);
  }
  return !disallowCache.get(u.origin)!.some((d) => u.pathname.startsWith(d));
}
const locsOf = (xml: string) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);

/** ページ本文から番地までの所在地を探す（最初に見つかったもの） */
export function findAddress(text: string): string | null {
  const t = text.normalize("NFKC").replace(/\s+/g, "");
  const m = /(東京都|北海道|(?:京都|大阪)府|[^\s、。「」()（）]{2,3}県)[^\s、。「」()（）|｜]{2,20}?(?:\d+丁目\d+(?:[-番]\d+)?(?:号)?|[一二三四五六七八九十]+丁目\d+(?:[-番]\d+)?(?:号)?|\d+-\d+(?:-\d+)?)/.exec(t);
  return m ? m[0] : null;
}
/** Google マップへのリンク・埋め込みから座標を探す */
export function findLatLng(html: string): [number, number] | null {
  const m = /[?&](?:q|ll|center)=(-?\d{2}\.\d+),\s*(-?\d{3}\.\d+)/.exec(html) ?? /@(-?\d{2}\.\d+),(-?\d{3}\.\d+)/.exec(html);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return lat > 20 && lat < 46 && lng > 122 && lng < 154 ? [lng, lat] : null;
}
/** 題名「建物名｜サイト名」「建物名 | 住所 | サイト名」から建物名 */
export function nameFromTitle(title: string): string {
  return title
    .split(/\s*[|｜]\s*/)[0]
    .replace(/^【[^】]*】/, "")
    .replace(/の(物件詳細|賃貸|オフィス情報).*$/, "")
    .trim();
}

interface Site {
  company: string;
  article: string;
  /** ビルのページの URL を集める */
  pages: () => Promise<string[]>;
}

const SITES: Site[] = [
  {
    company: "三菱地所",
    article: "三菱地所",
    pages: async () => {
      const urls = new Set<string>();
      const home = (await get("https://office.mec.co.jp/")) ?? "";
      const areaPages = new Set([...home.matchAll(/href="((?:https:\/\/office\.mec\.co\.jp)?\/?area\/[a-z0-9_-]+\.html)"/g)].map((m) => new URL(m[1], "https://office.mec.co.jp/").toString()));
      for (const html of [home, ...(await Promise.all([...areaPages].map(async (u) => (await get(u)) ?? "")))])
        for (const m of html.matchAll(/\/search\/detail\/(\d+)/g)) urls.add(`https://office.mec.co.jp/search/detail/${m[1]}`);
      return [...urls];
    },
  },
  {
    company: "住友不動産",
    article: "住友不動産",
    pages: async () => {
      const urls = new Set<string>();
      const home = (await get("https://office.sumitomo-rd.co.jp/")) ?? "";
      const areas = new Set([...home.matchAll(/\/list\?areaid=([a-z0-9_-]+)/g)].map((m) => m[1]));
      const lists = ["https://office-b.sumitomo-rd.co.jp/building/list/", ...[...areas].map((a) => `https://office.sumitomo-rd.co.jp/list?areaid=${a}`)];
      for (const l of lists) {
        const html = (await get(l)) ?? "";
        for (const m of html.matchAll(/href="((?:https:\/\/office(?:-b)?\.sumitomo-rd\.co\.jp)?\/building\/detail\/[a-z0-9_-]+\/[a-z0-9_-]+)\/?"/gi)) urls.add(new URL(m[1], "https://office.sumitomo-rd.co.jp/").toString());
      }
      return [...urls];
    },
  },
  {
    company: "野村不動産",
    article: "野村不動産",
    pages: async () => {
      const a = locsOf((await get("https://www.officenomura.jp/sitemap.xml")) ?? "").filter((u) => /\/details\//.test(u));
      const b = locsOf((await get("https://www.pmo-web.com/sitemap.xml")) ?? "").filter((u) => /^https:\/\/www\.pmo-web\.com\/[A-Za-z0-9]+\/$/.test(u) && !/\/(concept|setupoffice|search|sitemap|news|about|company|contact|faq|privacy|movie|feature|results|map|redirect|service|lounge|column|interview)\/$/i.test(u));
      return [...a, ...b];
    },
  },
];

async function qidOf(article: string): Promise<string | null> {
  try {
    const res = await fetch(`https://ja.wikipedia.org/w/api.php?format=json&formatversion=2&action=query&prop=pageprops&ppprop=wikibase_item&redirects=1&titles=${encodeURIComponent(article)}`, { headers: { "User-Agent": UA } });
    return res.ok ? ((await res.json()).query.pages[0]?.pageprops?.wikibase_item ?? null) : null;
  } catch {
    return null;
  }
}

const BIG = (b: { levels?: number | null; height?: number | null; building?: string | null }) =>
  (b.levels ?? 0) >= 3 || (b.height ?? 0) >= 10 || /^(commercial|office|retail|hotel)$/.test(b.building ?? "");

async function main() {
  const nameIndex: Map<string, { cid: string; lng: number; lat: number }[]> = existsSync(NAME_INDEX) ? new Map(Object.entries(JSON.parse(readFileSync(NAME_INDEX, "utf8")))) : new Map();
  const geo = new Geocoder(join(ROOT, "data/ingest/geocode-cache.json"));
  const tiles = existsSync(TILES) ? await TileLocator.open(TILES) : null;
  const out: unknown[] = [];
  const per: { company: string; pages: number; buildings: number; matched: number }[] = [];
  for (const s of only ? SITES.filter((x) => x.company === decodeURIComponent(only)) : SITES) {
    const qid = (await qidOf(s.article)) ?? `dev:${s.company}`;
    const pages = await s.pages();
    console.error(`${s.company}: ビルのページ ${pages.length}件`);
    let buildings = 0;
    let matched = 0;
    for (const url of pages) {
      if (!(await allowed(url))) continue;
      const html = await get(url);
      if (!html) continue;
      const d = parse(html);
      const name = nameFromTitle(d.querySelector("title")?.text ?? "");
      if (!name || name.length < 3 || /一覧|検索|トップ|お問い合わせ|ページが見つかりません/.test(name)) continue;
      buildings++;
      const titleAddr = (d.querySelector("title")?.text ?? "").split(/\s*[|｜]\s*/)[1];
      const address = (titleAddr && findAddress(titleAddr)) || findAddress(d.querySelector("body")?.text ?? "");
      const pos = findLatLng(html) ?? (address ? await geo.locate(address) : null);
      let cid: string | null = null;
      let at: [number, number] | null = null;
      let how = "";
      if (pos && tiles) {
        const b = await tiles.at(pos[0], pos[1], 30);
        if (b?.name && nameSimilarity(name, b.name) >= 0.5) {
          cid = b.cid;
          how = "公式サイトの所在地・地図の位置と建物名で照合";
        } else if (b && !b.name && b.exact && BIG(b)) {
          cid = b.cid;
          how = "公式サイトの所在地の位置にある建物（地図の建物に名前がなく、名前で確認できず。隣の建物の可能性あり）";
        }
        at = pos;
      }
      if (!cid) {
        const hits = nameIndex.get(normName(name)) ?? [];
        const near = pos ? hits.filter((h) => Math.hypot((h.lng - pos[0]) * 0.82, h.lat - pos[1]) * 111 < 3) : [];
        const pick = near.length === 1 ? near[0] : hits.length === 1 ? hits[0] : null;
        if (pick) {
          cid = pick.cid;
          at = [pick.lng, pick.lat];
          how = near.length === 1 ? "建物名と所在地で照合" : "建物名だけで照合（同名の建物は全国に1棟）";
        }
      }
      if (!cid) continue;
      matched++;
      out.push({
        title: name,
        url,
        wikidata_item: null,
        lng: at?.[0] ?? null,
        lat: at?.[1] ?? null,
        located_by: how,
        osm_cid: cid,
        osm_name: name,
        source: "official_site",
        relations: [{ role: "operator", label: "運営（自社オフィス一覧）", company: s.company, company_id: qid, jv: null }],
        review_flags: [`${s.company}の公式サイトの賃貸オフィス一覧に掲載${address ? `（所在地：${address}）` : ""}。所有者とは限らない`, how],
      });
    }
    per.push({ company: s.company, pages: pages.length, buildings, matched });
    console.error(`${s.company}: ビル ${buildings}件、照合 ${matched}件`);
  }
  geo.save();
  await tiles?.close();
  mkdirSync(join(ROOT, "data/ingest/developer-offices"), { recursive: true });
  // 前回の結果を残す（2026-11-29）：--only で回さなかった会社と、今回0件になった会社（回線切れ・サイトの作りの変化）は前回分を使う
  const OUT_FILE = join(ROOT, "data/ingest/developer-offices/buildings.json");
  const prev = existsSync(OUT_FILE) ? JSON.parse(readFileSync(OUT_FILE, "utf8")) : { per_company: [], buildings: [] };
  const companyOf = (b: any) => b.relations?.[0]?.company;
  for (const p of prev.per_company ?? []) {
    const now = per.find((x) => x.company === p.company);
    if (now && now.matched > 0) continue;
    if (now) console.error(`${p.company}: 今回0件のため前回分（${p.matched}件）を残す`);
    out.push(...(prev.buildings ?? []).filter((b: any) => companyOf(b) === p.company));
    if (now) Object.assign(now, { ...p, kept_previous: true });
    else per.push(p);
  }
  writeFileSync(OUT_FILE, JSON.stringify({ fetched_at: new Date().toISOString(), per_company: per, buildings: out }, null, 1) + "\n");
  console.log(per);
}

if (process.argv[1]?.endsWith("developer-offices.ts")) main();
