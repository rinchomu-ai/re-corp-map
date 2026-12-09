/**
 * 不動産会社の「賃貸ビル一覧」ポータル（静的に読めるもの）から、ビル名・所在地・竣工・設計・施工を取り、
 * office-dev.mjs の works.json 形式で書き出す（照合は office-dev.mjs の match に任せる）。2026-12-10 作成
 *   node scripts/focus/dev-portals.mjs [会社名,...]     取得（省略時は全社）
 *   OFFICE_GC_DIR=../re-corp-map-work/dev-portals OFFICE_GC_OUT=data/focus/pending/dev-portals.json node scripts/focus/office-dev.mjs match
 * 対象: 東京建物（tatemono-office.com）／ヒューリック（hulic.co.jp/business/rent）／東急不動産（office.tokyu-land.co.jp）／サンケイビル
 * 作業フォルダ: ../re-corp-map-work/dev-portals/（cache/<ホスト>/、works.json）
 * 守ること: 同じホストへは1.2秒以上空ける。robots.txt で禁止されたパスは読まない（4社とも一覧・詳細は禁止なし、2026-12-10 確認）。本文は保存・転載せず事実と出典URLだけ使う。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";

const ROOT = join(import.meta.dirname, "..", "..");
const TMP = resolve(process.env.OFFICE_GC_DIR ?? join(ROOT, "..", "re-corp-map-work", "dev-portals"));
mkdirSync(TMP, { recursive: true });
const ONLY = process.argv[2] ? new Set(process.argv[2].split(",")) : null;
const UA = "Mozilla/5.0 (re-corp-map-research)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const last = {};

async function get(url) {
  const host = new URL(url).host;
  const dir = join(TMP, "cache", host);
  mkdirSync(dir, { recursive: true });
  const f = join(dir, createHash("sha1").update(url).digest("hex") + ".html");
  if (existsSync(f)) return readFileSync(f, "utf8");
  const gap = Date.now() - (last[host] ?? 0);
  if (gap < 1200) await sleep(1200 - gap);
  last[host] = Date.now();
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000) });
      if (!r.ok) return "";
      const t = await r.text();
      writeFileSync(f, t);
      return t;
    } catch { await sleep(1500 * (i + 1)); }
  }
  return "";
}

const dec = (s) => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");
/** HTML → 「|」区切りのテキスト */
const flat = (h) => dec(h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "").replace(/<[^>]*>/g, "|")).replace(/\s+/g, " ").replace(/(\| ?)+/g, "|");
/** ラベルの次の値 */
const val = (t, labels) => {
  for (const l of labels) {
    const m = t.match(new RegExp("\\|" + l + "\\|([^|]+)"));
    if (m) return m[1].trim();
  }
  return "";
};
const PREFS = /^(北海道|東京都|大阪府|京都府|.{2,3}県)/;
const BUILDER = /(組|建設|工務店|工業|ハウス|建築|土木|施工|住建|技建|ホーム)$/;
/** 施工欄 → [会社, ...]（共同企業体の略称だけの名前は捨てる） */
function builders(s) {
  const x = s.normalize("NFKC").replace(/株式会社|\(株\)|㈱|共同企業体|JV|建設工事共同企業体|特定建設工事/g, "").replace(/[（(][^)）]*[)）]/g, "");
  return [...new Set(x.split(/[・／/、,＋+&]|\s+/).map((v) => v.trim()).filter((v) => v.length >= 2 && BUILDER.test(v)))];
}
const designs = (s) => s.normalize("NFKC").replace(/株式会社|\(株\)|㈱/g, "").replace(/一級建築士事務所/g, "").trim();

const SOURCES = {
  東京建物: {
    note: "tatemono-office.com の物件ページ（sitemap の property）",
    async urls() {
      const x = await get("https://tatemono-office.com/property-sitemap.xml");
      return [...x.matchAll(/https:\/\/tatemono-office\.com\/property\/\d+\//g)].map((m) => m[0]);
    },
    parse: (h) => ({ title: dec(h.match(/<title>([^<|]+)/)?.[1] ?? "").trim() }),
  },
  ヒューリック: {
    note: "hulic.co.jp/business/rent/<種別>?page=N の物件ページ",
    async urls() {
      const s = new Set();
      for (const cat of ["office", "commercial", "hotel", "bank", "asset", "senior"])
        for (let p = 1; p < 60; p++) {
          const h = await get(`https://www.hulic.co.jp/business/rent/${cat}?page=${p}`);
          const n = s.size;
          for (const m of h.matchAll(new RegExp(`rent/${cat}/(\\d+)`, "g"))) s.add(`https://www.hulic.co.jp/business/rent/${cat}/${m[1]}`);
          if (s.size === n) break;
        }
      return [...s];
    },
    parse: (h, t) => ({ title: t.match(/\|物件詳細：([^|]+)/)?.[1]?.trim() ?? "" }),
  },
  東急不動産: {
    note: "office.tokyu-land.co.jp の bldglist（地区別）と bldg ページ",
    async urls() {
      const s = new Set();
      const top = await get("https://office.tokyu-land.co.jp/");
      const lists = new Set(["https://office.tokyu-land.co.jp/search-bldg/", "https://office.tokyu-land.co.jp/bldglist/?t_bc=1"]);
      for (const m of top.matchAll(/https:\/\/office\.tokyu-land\.co\.jp\/bldglist\/\?[^"'\s]+/g)) lists.add(dec(m[0]));
      for (const l of lists) {
        const h = await get(l);
        for (const m of h.matchAll(/https:\/\/office\.tokyu-land\.co\.jp\/bldg\/[A-Za-z0-9_\-]+\//g)) s.add(m[0]);
      }
      return [...s];
    },
    parse: (h) => ({ title: dec(h.match(/<title>([^<|｜]+)/)?.[1] ?? "").trim() }),
  },
  サンケイビル: {
    note: "sankeibldg.co.jp/business/building/ のビル別ページ",
    async urls() {
      const s = new Set();
      for (const l of ["https://www.sankeibldg.co.jp/business/building/", "https://www.sankeibldg.co.jp/business/building/office/", "https://www.sankeibldg.co.jp/business/building/commercial/"]) {
        const h = await get(l);
        for (const m of h.matchAll(/(?:https:\/\/www\.sankeibldg\.co\.jp)?(\/business\/building\/(?:office|commercial|other)\/[A-Za-z0-9_\-]+\.html)/g)) s.add("https://www.sankeibldg.co.jp" + m[1]);
      }
      return [...s];
    },
    parse: (h, t) => ({ title: t.match(/\|([^|]+)\|物件概要\|/)?.[1]?.trim() ?? "" }),
  },
};

const works = existsSync(join(TMP, "works.json")) ? JSON.parse(readFileSync(join(TMP, "works.json"), "utf8")) : {};
for (const [company, S] of Object.entries(SOURCES)) {
  if (ONLY && !ONLY.has(company)) continue;
  const urls = await S.urls();
  console.error(`${company}: ページ ${urls.length}件`);
  const items = [];
  for (const url of urls) {
    const h = await get(url);
    if (!h) continue;
    const t = flat(h.slice(h.indexOf("<body") < 0 ? 0 : h.indexOf("<body")));
    const loc = val(t, ["所在地", "住所"]).normalize("NFKC").replace(/\s+/g, "");
    const { title } = S.parse(h, t);
    if (!title || !loc) continue;
    const b = val(t, ["施工"]), d = val(t, ["設計"]);
    const pref = loc.match(PREFS)?.[1] ?? "";
    items.push({
      gc: "crawl:" + new URL(url).host, company, extra: "", title, url, pref, loc,
      year: val(t, ["竣工年月日", "竣工年月", "竣工"]), period: "", use: val(t, ["用途"]),
      scale: val(t, ["建物規模", "規模", "構造・規模"]), floorArea: val(t, ["延床面積"]),
      design: designs(d), operator: "", designBuild: false, kind: "", clients: [company],
      builders: builders(b), jv: /共同企業体|JV/.test(b) ? b : "", type: "新築工事", listOnly: false, keepAll: true,
    });
  }
  const cnt = (k) => items.filter((x) => x[k] && (!Array.isArray(x[k]) || x[k].length)).length;
  console.error(`${company}: 取れた ${items.length}件（設計${cnt("design")} 施工${cnt("builders")} 竣工${cnt("year")}）`);
  works["crawl:" + company] = { name: company, company, total: urls.length, totalNote: S.note, sourceUrl: urls[0] ?? "", sourceNote: "", officeAll: items.length, kanto: items.length, csvItems: items, items };
  writeFileSync(join(TMP, "works.json"), JSON.stringify(works, null, 1));
}
