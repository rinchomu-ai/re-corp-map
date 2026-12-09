/**
 * bb-building.net（ビル景 JAPAN）の東京以外の都市の一覧→建物ページを取り、座標・建築主・設計・施工を records.json に集める。
 *   node scripts/focus/bb-cities.mjs [出力dir]   （既定 ../re-corp-map-work/bb-cities。cache/ に取得済みページを残すので止まっても続きから）
 * 対象：大阪（tatemono/list-*）・名古屋・横浜・福岡・札幌・神戸・京都（city/list-*）。同じホストには2.1秒以上あける。robots.txt なし。
 * 照合は bb-cities-match.ts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = join(import.meta.dirname, "..", "..");
const OUT = process.argv[2] ?? join(ROOT, "..", "re-corp-map-work", "bb-cities");
const CACHE = join(OUT, "cache");
mkdirSync(CACHE, { recursive: true });
const B = "https://bb-building.net/";
const get = async (u) => {
  const f = join(CACHE, u.replace(/[^\w.]/g, "_"));
  if (existsSync(f)) return readFileSync(f, "utf8");
  await new Promise((s) => setTimeout(s, 2100));
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0 (re-corp-map research)" } });
      const t = r.ok ? await r.text() : "";
      writeFileSync(f, t);
      return t;
    } catch { await new Promise((s) => setTimeout(s, 30000)); }
  }
  return "";
};
const LISTS = {
  osaka: ["tatemono/list-kita.html", "tatemono/list-nishi.html", "tatemono/list-tyuou.html", "tatemono/list-other.html", "city/list-osaka-all.html"],
  nagoya: ["city/list-aichi-nagoya.html"],
  yokohama: ["city/list-kanagawa-yokohama.html"],
  fukuoka: ["city/list-fukuoka-fukuoka.html"],
  sapporo: ["city/list-hokkaido-sapporo.html"],
  kobe: ["city/list-hyogo-kobe.html"],
  kyoto: ["city/list-kyoto-kyoto.html"],
  hiroshima: ["city/list-hiroshima-hiroshima.html"],
  sendai: ["city/list-miyagi-sendai.html"],
  kawasaki: ["city/list-kanagawa-kawasaki.html"],
  saitama: ["city/list-saitama-saitama.html"],
  chiba: ["city/list-chiba-chiba.html"],
  kitakyushu: ["city/list-fukuoka-kitakyushu.html"],
  okayama: ["city/list-okayama-okayama.html"],
  kumamoto: ["city/list-kumamoto-kumamoto.html"],
  niigata: ["city/list-nigata-nigata.html"],
};
const only = process.argv.slice(3);
const recFile = join(OUT, "records.json");
const recs = existsSync(recFile) ? JSON.parse(readFileSync(recFile, "utf8")) : {};
for (const [city, lists] of Object.entries(LISTS)) {
  if (only.length && !only.includes(city)) continue;
  const urls = new Set();
  for (const l of lists) {
    const h = await get(B + l);
    const dir = B + l.replace(/[^/]*$/, "");
    for (const m of h.matchAll(/href="((?:info|osaka)\/[\w-]+\.html)"/g)) urls.add(dir + m[1]);
  }
  console.log(city, "建物ページ", urls.size);
  let n = 0;
  for (const url of urls) {
    if (recs[url]) continue;
    const h = await get(url);
    const ll = h.match(/query=([\d.]+),\s*([\d.]+)/);
    const t = h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "").replace(/<[^>]*>/g, "\n").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n");
    const f = (k) => { const v = t.match(new RegExp(`\n\s*${k}\s*\n\s*([^\n]+)`))?.[1]?.trim() ?? null; return v && !/^(竣工年|階数|延べ|建築主|設計|施工|所在地|周辺)/.test(v) ? v : null; };
    recs[url] = {
      city, url, title: (h.match(/<title>([^<]+)/)?.[1] ?? "").replace(/の紹介.*$/, "").trim(),
      lat: ll ? Number(ll[1]) : null, lng: ll ? Number(ll[2]) : null,
      year: f("竣工年"), floors: f("階数\/高さ"), owner: f("建築主"), designer: f("設計"), gc: f("施工"), addr: f("所在地"),
    };
    if (++n % 50 === 0) { writeFileSync(recFile, JSON.stringify(recs)); console.log(city, n); }
  }
  writeFileSync(recFile, JSON.stringify(recs));
}
console.log("done", Object.keys(recs).length);
