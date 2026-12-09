/**
 * bb-building.net（ビル景 JAPAN）の地域一覧（city/list-<県>-<市>.html）を1地域ずつ取り、建物ページの座標・建築主・設計・施工を集める。
 *   node scripts/focus/bb-region-fetch.mjs <地域slug> [<地域slug> ...]
 *     例：node scripts/focus/bb-region-fetch.mjs chiba-chiba hyogo-amagasaki
 *   出力：../re-corp-map-work/bb-regions/<地域slug>.json（建物URL → 項目）
 * 取得済みページは ../re-corp-map-work/bb-cities/cache/ を共用するので、止まっても続きから。
 * 同じホストには2.1秒以上あける。robots.txt なし。照合は bb-region-match.ts。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = join(import.meta.dirname, "..", "..");
const W = join(ROOT, "..", "re-corp-map-work");
const CACHE = join(W, "bb-cities", "cache");
const OUTD = join(W, "bb-regions");
mkdirSync(CACHE, { recursive: true });
mkdirSync(OUTD, { recursive: true });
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
const field = (t, k) => {
  const v = t.match(new RegExp("\\n\\s*" + k + "\\s*\\n\\s*([^\\n]+)"))?.[1]?.trim() ?? null;
  return v && !/^(竣工年|階数|延べ|建築主|設計|施工|所在地|周辺)/.test(v) ? v : null;
};
for (const slug of process.argv.slice(2)) {
  const recFile = join(OUTD, slug + ".json");
  const recs = existsSync(recFile) ? JSON.parse(readFileSync(recFile, "utf8")) : {};
  const list = "city/list-" + slug + ".html";
  const h = await get(B + list);
  const urls = new Set();
  // 一覧ページ（city/ 配下）からの相対リンク。href="info/xxx.html" は city/info/xxx.html を指す
  for (const m of h.matchAll(/href="((?:info|osaka)\/[\w-]+\.html)"/g)) urls.add(B + "city/" + m[1]);
  console.log(slug, "一覧", urls.size, h ? "" : "（一覧が取れず）");
  let n = 0;
  for (const url of urls) {
    if (recs[url]) continue;
    const p = await get(url);
    const ll = p.match(/query=([\d.]+),\s*([\d.]+)/);
    const t = p.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "").replace(/<[^>]*>/g, "\n").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n");
    recs[url] = {
      city: slug, url, title: (p.match(/<title>([^<]+)/)?.[1] ?? "").replace(/の紹介.*$/, "").trim(),
      lat: ll ? Number(ll[1]) : null, lng: ll ? Number(ll[2]) : null,
      year: field(t, "竣工年"), floors: field(t, "階数\\/高さ"), owner: field(t, "建築主"), designer: field(t, "設計"), gc: field(t, "施工"), addr: field(t, "所在地"),
    };
    if (++n % 50 === 0) writeFileSync(recFile, JSON.stringify(recs));
  }
  writeFileSync(recFile, JSON.stringify(recs));
  console.log(slug, "完了", Object.keys(recs).length, "件");
}
