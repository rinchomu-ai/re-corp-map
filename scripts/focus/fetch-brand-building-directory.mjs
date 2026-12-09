/**
 * Official brand facility directories -> name/address supplement CSV.
 * Usage: node scripts/focus/fetch-brand-building-directory.mjs
 * Output: Desktop/__brand_building_directory.csv
 * No paid API, AI, or geocoding is used. Addresses come from official facility lists.
 */
import { writeFileSync, renameSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";

const OUT = resolve(process.env.BRAND_DIRECTORY_OUT ?? join(homedir(), "Desktop", "__brand_building_directory.csv"));
const UA = "re-corp-map-research/0.1";
const headers = ["ブランド", "建物・施設名", "住所", "住所の粒度", "開設・竣工年", "事業者候補", "候補の役割", "公式施設ページ", "一覧出典"];
const records = new Map();
const lastRequest = new Map();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const decode = (s) => s.replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#0?39;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, x) => String.fromCodePoint(parseInt(x, 16))).replace(/&#(\d+);/g, (_, x) => String.fromCodePoint(+x));
const text = (s) => decode(s.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
const cell = (s) => '"' + String(s ?? "").replace(/"/g, '""') + '"';

async function get(url) {
  const host = new URL(url).host;
  const gap = Date.now() - (lastRequest.get(host) ?? 0);
  if (gap < 1200) await wait(1200 - gap);
  lastRequest.set(host, Date.now());
  for (let attempt = 0; attempt < 3; attempt++) {
    const ac = new AbortController(), timer = setTimeout(() => ac.abort(), 30000);
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: ac.signal });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const buf = Buffer.from(await res.arrayBuffer()), type = res.headers.get("content-type") ?? "";
      return /shift_jis|sjis/i.test(type) ? new TextDecoder("shift_jis").decode(buf) : buf.toString("utf8");
    } catch (e) {
      if (attempt === 2) throw new Error(url + ": " + String(e).slice(0, 120));
      await wait(1500 * (attempt + 1));
    } finally { clearTimeout(timer); }
  }
  return "";
}

function save() {
  const rows = [...records.values()];
  const csv = "\uFEFF" + [headers, ...rows.map((r) => headers.map((h) => r[h] ?? ""))].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
  mkdirSync(dirname(OUT), { recursive: true });
  const tmp = OUT + ".tmp";
  writeFileSync(tmp, csv, "utf8");
  renameSync(tmp, OUT);
  console.log("保存: " + rows.length + "件 → " + OUT);
}

function add(r) {
  if (!r.name || !r.address || /海外|マレーシア|台湾|中国/.test(r.name + " " + r.address)) return;
  const key = r.brand + "\u0000" + r.name + "\u0000" + r.address;
  records.set(key, {
    "ブランド": r.brand, "建物・施設名": r.name, "住所": r.address, "住所の粒度": /\d/.test(r.address) ? "番地・番号あり" : "市区町村・町名まで（番地なし）", "開設・竣工年": r.year ?? "",
    "事業者候補": r.company, "候補の役割": r.role, "公式施設ページ": r.url, "一覧出典": r.listUrl,
  });
  if (records.size % 50 === 0) save();
}

async function aeon() {
  const base = "https://www.aeonmall.com/facility/";
  for (let p = 1; p <= 5; p++) {
    const url = p === 1 ? base : base + "page/" + p + "/";
    const html = await get(url);
    const links = [...html.matchAll(/<a href="(https:\/\/www\.aeonmall\.com\/facility\/detail\/[^" ]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
    if (!links.length) break;
    for (const m of links) {
      const block = m[2];
      const name = text(block.match(/<dt[^>]*class="f_name"[^>]*>([\s\S]*?)<\/dt>/i)?.[1] ?? "");
      const address = text(block.match(/<dd[^>]*class="f_address"[^>]*>([\s\S]*?)<\/dd>/i)?.[1] ?? "").replace(/^住所\s*/, "");
      const year = text(block.match(/<dd[^>]*class="f_open"[^>]*>([\s\S]*?)<\/dd>/i)?.[1] ?? "").match(/\d{4}年/)?.[0] ?? "";
      if (!/^イオンモール/.test(name)) continue;
      add({ brand: "イオンモール", name, address, year, company: "イオンモール株式会社", role: "施設ブランド・運営候補（個別施設の所有者とは限らない）", url: m[1], listUrl: base });
    }
    console.log("AEON MALL: page " + p + "/5 (" + records.size + "件)");
  }
}

async function premiumOutlets() {
  const url = "https://www.premiumoutlets.co.jp/area/", html = await get(url);
  const blocks = [...html.matchAll(/<p[^>]*itemprop="address"[^>]*>[\s\S]*?<\/p>/gi)];
  for (const m of blocks) {
    const sectionAt = html.lastIndexOf('<div class="facility-detail__inner"', m.index);
    const preceding = html.slice(Math.max(0, sectionAt), m.index);
    const names = [...preceding.matchAll(/<div class="facility-detail__name[^"]*"[^>]*>\s*<a href="(\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
    const lastName = names.at(-1);
    const name = text(lastName?.[2] ?? "");
    const address = text(m[0]).replace(/^住所\s*[:：]?\s*/, "").replace(/〒\s*\d{3}-?\d{4}\s*/, "");
    const href = lastName?.[1];
    if (!/プレミアム・アウトレット/.test(name)) continue;
    add({ brand: "プレミアム・アウトレット", name, address, company: "三菱地所・サイモン株式会社", role: "施設ブランド・運営候補", url: href ? new URL(href, "https://www.premiumoutlets.co.jp").href : url, listUrl: url });
  }
  console.log("Premium Outlets: " + blocks.length + " addresses (" + records.size + "件)");
}

async function parkAxis() {
  const url = "https://mfhl.mitsui-chintai.co.jp/chintai/plan/", html = await get(url);
  const cards = [...html.matchAll(/<h5 class="c-article-list3__title1__label1">([\s\S]*?)<\/h5>[\s\S]*?<table class="c-article-list3__table1">([\s\S]*?)<\/table>/gi)];
  for (const m of cards) {
    const name = text(m[1]), address = text(m[2].match(/<th>\s*所在地\s*<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>/i)?.[1] ?? "");
    if (!/パークアクシス/.test(name)) continue;
    add({ brand: "パークアクシス", name, address, company: "三井不動産レジデンシャルリース株式会社", role: "企画・賃貸管理候補（個別所有者とは限らない）", url, listUrl: url });
  }
  console.log("Park Axis: " + cards.length + " listings (" + records.size + "件)");
}

async function mitsuiShoppingPark() {
  const url = "https://mitsui-shopping-park.com/?lang=j", html = await get(url);
  const cards = [...html.matchAll(/<li[^>]*data-facility-type="[^"]+"[^>]*>([\s\S]*?)<\/li>/gi)];
  for (const m of cards) {
    const block = m[1], name = text(block.match(/<dt[^>]*>([\s\S]*?)<\/dt>/i)?.[1] ?? "");
    const address = text(block.match(/<dd[^>]*>([\s\S]*?)<\/dd>/i)?.[1] ?? "");
    const href = block.match(/<a href="(https:\/\/mitsui-shopping-park\.com\/[^"]+)"/i)?.[1];
    if (!name || !/[都道府県]/.test(address) || !href) continue;
    const company = /三井アウトレットパーク/.test(name)
      ? "三井不動産株式会社（開発）／三井不動産商業マネジメント株式会社（運営・管理）"
      : "三井不動産グループ（施設ごとに開発・運営会社が異なる）";
    add({ brand: /三井アウトレットパーク/.test(name) ? "三井アウトレットパーク" : "三井ショッピングパーク", name, address, company, role: "施設ブランド・開発／運営候補（個別物件の権利関係は要確認）", url: href, listUrl: url });
  }
  console.log("Mitsui Shopping Park: " + cards.length + " cards (" + records.size + "件)");
}

await aeon();
await premiumOutlets();
await parkAxis();
await mitsuiShoppingPark();
save();
