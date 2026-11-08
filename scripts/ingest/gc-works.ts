/**
 * 大手ゼネコンの公式サイトの「施工実績」から、施工した建物の候補を作る（会社ごとの設定）
 *   npx tsx scripts/ingest/gc-works.ts [--only=大林組]
 *
 * - 各社サイトの検索画面が読む実績データ（JSON）か、実績一覧ページ→詳細ページを読む。robots.txt を守り 1.2秒間隔
 * - 土木（橋・ダム・道路等）と改修・耐震・解体の工事は除く（新築時の施工会社と混同しないため）
 * - 照合：全国で同名の建物が1棟 → それ以外は所在地（市区町村）の中心から15km以内に同名が1棟だけのとき
 * 出力: data/ingest/gc-official/works.json（publish.ts が読む。すべて未検証）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "node-html-parser";
import { Geocoder, normName } from "../lib/locate";

const ROOT = join(import.meta.dirname, "..", "..");
const UA = process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1";
const NAME_INDEX = process.env.NAME_INDEX_FILE ?? join(ROOT, "../re-corp-map-work/out/osm-name-index.json");
const only = process.argv.find((a) => a.startsWith("--only="))?.split("=")[1];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Work {
  title: string;
  location: string | null;
  year: string | null;
  url: string;
  civil: boolean;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  await sleep(1200);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return (await res.json()) as T;
}
async function getText(url: string): Promise<string | null> {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  await sleep(1200);
  return res.ok ? res.text() : null;
}

const CIVIL = /インフラ|土木|橋|ダム|道路|トンネル|鉄道|上下水道|河川|港湾|空港|造成|土工事|区画整理|エネルギー|プラント|ライフライン|護岸|堤防/;

/** 会社ごとの読み取り方 */
export const GCS: { company: string; article: string; load: () => Promise<Work[]> }[] = [
  {
    company: "大林組",
    article: "大林組",
    load: async () => {
      type E = { title: string; page_url: string; completion_year: string; location: string; works_category: { parent: { label: string }; item: { label: string } }[] };
      const j = await getJson<{ entries: E[] }>("https://www.obayashi.co.jp/works/api/entry_list.json");
      return j.entries.map((e) => ({
        title: e.title,
        location: e.location || null,
        year: e.completion_year || null,
        url: new URL(e.page_url, "https://www.obayashi.co.jp").toString(),
        civil: e.works_category.some((c) => CIVIL.test(c.parent.label) || CIVIL.test(c.item.label)),
      }));
    },
  },
  {
    company: "大成建設",
    article: "大成建設",
    load: async () => {
      type E = { title: string; url: string; location: string; completion: string; civil_work_categories: string; architecture_categories: string };
      const j = await getJson<E[]>("https://www.taisei.co.jp/works/json/search.json");
      return j.map((e) => ({
        title: e.title,
        location: e.location || null,
        year: e.completion?.replace(/年$/, "") || null,
        url: new URL(e.url, "https://www.taisei.co.jp").toString(),
        civil: !!e.civil_work_categories || /infrastructure/.test(e.architecture_categories),
      }));
    },
  },
  {
    company: "戸田建設",
    article: "戸田建設",
    load: async () => {
      type E = { title: string; url: string; date: string; category: string; area: string; location: string };
      const j = await getJson<{ data: E[] }>("https://www.toda.co.jp/assets/scripts/json/works.json");
      return j.data.map((e) => ({
        title: e.title,
        location: `${e.area ?? ""}${e.location ?? ""}` || null,
        year: e.date || null,
        url: new URL(e.url, "https://www.toda.co.jp").toString(),
        civil: CIVIL.test(e.category),
      }));
    },
  },
  {
    company: "清水建設",
    article: "清水建設",
    load: async () => {
      // 実績一覧（?page=N）から詳細ページを集め、詳細の「所在地」を読む。ファイル名の分類（jp_off_ 等）で土木を除く
      const links = new Set<string>();
      for (let page = 1; page <= 300; page++) {
        const html = await getText(`https://www.shimz.co.jp/works/index.html?page=${page}`);
        if (!html) break;
        const before = links.size;
        for (const m of html.matchAll(/href="(\/works\/jp_[a-z0-9_-]+\.html)"/g)) links.add(m[1]);
        if (links.size === before) break; // 新しい実績がなくなったら終わり
      }
      const out: Work[] = [];
      for (const path of links) {
        const kind = /^\/works\/jp_([a-z]+)_/.exec(path)?.[1] ?? "";
        const civil = /^(bri|tun|dam|road|rail|riv|port|city|ene|disa|civ|land|air)$/.test(kind);
        if (civil) {
          out.push({ title: path, location: null, year: null, url: `https://www.shimz.co.jp${path}`, civil });
          continue;
        }
        const html = await getText(`https://www.shimz.co.jp${path}`);
        if (!html) continue;
        const d = parse(html);
        const title = d.querySelector("h1")?.text.replace(/\s+/g, " ").trim() ?? "";
        let location: string | null = null;
        for (const th of d.querySelectorAll("th,dt")) if (/^所在地/.test(th.text.trim())) location = th.nextElementSibling?.text.replace(/\s+/g, "").trim() ?? null;
        const year = /_(\d{4})\d{2}_/.exec(path)?.[1] ?? null;
        if (title) out.push({ title, location, year, url: `https://www.shimz.co.jp${path}`, civil });
      }
      return out;
    },
  },
];

// 長谷工コーポレーション（マンション施工の最大手）：年別の一覧（建物名のみ）と、用途・地域別の一覧からたどる詳細ページ（所在地あり）
GCS.push({
  company: "長谷工コーポレーション",
  article: "長谷工コーポレーション",
  load: async () => {
    const base = "https://www.haseko.co.jp/hc/technology/works/";
    const out: Work[] = [];
    const lists = ["year/2019.html", "year/2020.html", "year/2021.html", "year/2022.html", "year/2023.html", "year/past.html", "purpose/mansion.html", "purpose/building.html", "purpose/senior.html", "area/shutoken.html", "area/kinkiken.html", "area/toukaiken.html"];
    const details = new Set<string>();
    for (const l of lists) {
      const html = await getText(base + l);
      if (!html) continue;
      for (const m of html.matchAll(/works\/(\d{6}_\d+)\.html/g)) details.add(m[1]);
      // 年別の一覧は建物名だけ（<p class="textLink"><span>名前</span>）
      for (const m of html.matchAll(/class="textLink"><span>([^<]{3,60})<\/span>/g))
        if (!out.some((w) => w.title === m[1].trim())) out.push({ title: m[1].trim(), location: null, year: /year\/(\d{4})/.exec(l)?.[1] ?? null, url: base + l, civil: false });
    }
    for (const id of details) {
      const html = await getText(`${base}${id}.html`);
      if (!html) continue;
      const d = parse(html);
      const title = (d.querySelector("title")?.text ?? "").split("｜")[0].trim();
      let location: string | null = null;
      let use = "";
      for (const th of d.querySelectorAll("th,dt")) {
        const k = th.text.trim();
        const v = th.nextElementSibling?.text.replace(/\s+/g, "").trim() ?? "";
        if (k === "所在地") location = v;
        if (k === "用途") use = v;
      }
      const i = out.findIndex((w) => w.title === title);
      const w = { title, location, year: id.slice(0, 4), url: `${base}${id}.html`, civil: /土木|橋|道路/.test(use) };
      if (i >= 0) out[i] = w;
      else if (title) out.push(w);
    }
    return out;
  },
});

const RENOVATION =/改修|改築|耐震|リニューアル|解体|補強|修繕|増築|移築|復元|保存|再建/;

/** 実績名を地図の建物名と照合しやすい形に（工事名の語尾・括弧を除く） */
export function cleanTitle(t: string): string {
  return t
    .normalize("NFKC")
    .replace(/\s*[（(][^）)]*[）)]\s*/g, " ")
    .replace(/(新築|建設|建築)?(工事|計画|プロジェクト)$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

async function qidOf(article: string): Promise<string | null> {
  try {
    const res = await fetch(`https://ja.wikipedia.org/w/api.php?format=json&formatversion=2&action=query&prop=pageprops&ppprop=wikibase_item&redirects=1&titles=${encodeURIComponent(article)}`, { headers: { "User-Agent": UA } });
    return res.ok ? ((await res.json()).query.pages[0]?.pageprops?.wikibase_item ?? null) : null;
  } catch {
    return null;
  }
}

const dist = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) * 111;

async function main() {
  const nameIndex: Map<string, { cid: string; lng: number; lat: number }[]> = existsSync(NAME_INDEX) ? new Map(Object.entries(JSON.parse(readFileSync(NAME_INDEX, "utf8")))) : new Map();
  const geo = new Geocoder(join(ROOT, "data/ingest/geocode-cache.json"));
  const out: unknown[] = [];
  const per: { company: string; status: string; works: number; buildings: number; matched: number }[] = [];
  for (const g of only ? GCS.filter((x) => x.company === decodeURIComponent(only)) : GCS) {
    let works: Work[] = [];
    let status = "ok";
    try {
      works = await g.load();
    } catch (e) {
      status = String(e);
    }
    const qid = (await qidOf(g.article)) ?? `gc:${g.company}`;
    let buildings = 0;
    let matched = 0;
    for (const w of works) {
      if (w.civil || RENOVATION.test(w.title)) continue;
      buildings++;
      const name = cleanTitle(w.title);
      // 「A（B）」「A・B」のように複数の名前があれば、どれかで照合する
      const names = [...new Set([name, ...w.title.normalize("NFKC").split(/[（()）・／/]/).map((s) => cleanTitle(s)).filter((s) => s.length >= 4)])];
      let hit: { cid: string; lng: number; lat: number } | null = null;
      let how = "";
      for (const n of names) {
        const hits = nameIndex.get(normName(n)) ?? [];
        if (hits.length === 1) {
          hit = hits[0];
          how = "建物名だけで照合（同名の建物は全国に1棟）";
          break;
        }
        if (hits.length > 1 && w.location && /[市区町村郡]/.test(w.location)) {
          const c = await geo.locate(w.location);
          const near = c ? hits.filter((h) => dist([h.lng, h.lat], c) < 15) : [];
          if (near.length === 1) {
            hit = near[0];
            how = "建物名と所在地（市区町村）で照合";
            break;
          }
        }
      }
      if (!hit) continue;
      matched++;
      out.push({
        title: name,
        url: w.url,
        wikidata_item: null,
        lng: hit.lng,
        lat: hit.lat,
        located_by: how,
        osm_cid: hit.cid,
        osm_name: name,
        source: "official_site",
        relations: [{ role: "general_contractor", label: "施工", company: g.company, company_id: qid, jv: null }],
        review_flags: [`${g.company}の公式サイトの施工実績から（${w.year ? `${w.year}年竣工。` : ""}JV・一部工事の可能性あり）`, how],
      });
    }
    per.push({ company: g.company, status, works: works.length, buildings, matched });
    console.error(`${g.company}: ${status} 実績 ${works.length}件（建築の新築 ${buildings}件）、照合 ${matched}件`);
  }
  geo.save();
  mkdirSync(join(ROOT, "data/ingest/gc-official"), { recursive: true });
  writeFileSync(join(ROOT, "data/ingest/gc-official/works.json"), JSON.stringify({ fetched_at: new Date().toISOString(), per_company: per, buildings: out }, null, 1) + "\n");
  console.log(per);
}

if (process.argv[1]?.endsWith("gc-works.ts")) main();
