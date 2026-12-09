/**
 * skyskysky.net（日本の超高層ビル。高さ100m以上・建設中60m以上の建物ごとのページ）を都市ごとに取る。
 *   node scripts/focus/sky-fetch.mjs <県dir/市file> ...   例：27osaka/02kita  23aichi/01nagoya
 *   出力：../re-corp-map-work/sky/<県dir>_<市file>.json（建物URL → 項目）。座標はページ内の Google 地図の埋め込みの中心（!2d経度 !3d緯度）。
 * 一覧 building-japan/<県>/<市>.html と construction-japan/<県>/<市>.html の両方。2.1秒間隔・キャッシュあり。robots.txt なし。
 * 照合は sky-match.ts。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const W = join(import.meta.dirname, "..", "..", "..", "re-corp-map-work", "sky");
const CACHE = join(W, "cache");
mkdirSync(CACHE, { recursive: true });
const B = "https://skyskysky.net/";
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
  const v = t.match(new RegExp("\n\\s*" + k + "\\s*\n\\s*([^\n]+)"))?.[1]?.trim() ?? null;
  return v && !/^(名　称|所在地|最寄駅|建築主|設計|施　工|用　途)/.test(v) ? v : null;
};
const resolve = (base, href) => new URL(href, base).href;
for (const slug of process.argv.slice(2)) {
  const out = join(W, slug.replace("/", "_") + ".json");
  const recs = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : {};
  const urls = new Set();
  for (const kind of ["building-japan", "construction-japan"]) {
    const lu = `${B}${kind}/${slug}.html`;
    const h = await get(lu);
    for (const m of h.matchAll(/href="((?:\.\.\/)*(?:construction\/[\w-]+|[\w-]+\/[\w-]+)\.html)"/g)) {
      const u = resolve(lu, m[1]);
      if (/skyskysky\.net\/(construction\/\d[\w-]*|building-japan\/[\w]+\/[\w]+\/[\w-]+)\.html$/.test(u)) urls.add(u);
    }
  }
  console.log(slug, "一覧", urls.size);
  let n = 0;
  for (const url of urls) {
    if (recs[url]) continue;
    const p = await get(url);
    const ll = p.match(/!2d([\d.]+)!3d([\d.]+)/);
    const t = p.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "").replace(/<[^>]*>/g, "\n").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n");
    recs[url] = {
      city: slug, url, plan: url.includes("/construction/"), title: field(t, "名\\s*称") ?? (p.match(/<title>([^<]+)/)?.[1] ?? "").replace(/[／/].*$/, "").trim(),
      lat: ll ? Number(ll[2]) : null, lng: ll ? Number(ll[1]) : null,
      owner: field(t, "建築主"), designer: field(t, "設計(?:・監理)?"), gc: field(t, "施\\s*工"), addr: field(t, "所在地"), floors: field(t, "階\\s*数"), year: field(t, "竣\\s*工"), height: field(t, "高\\s*さ"),
    };
    if (++n % 50 === 0) writeFileSync(out, JSON.stringify(recs));
  }
  writeFileSync(out, JSON.stringify(recs));
  console.log(slug, "完了", Object.keys(recs).length, "件");
}
