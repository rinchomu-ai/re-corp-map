/**
 * UR賃貸住宅の団地（ur-net.go.jp/chintai の sitemap にある 20_xxxx_map.html）から 団地名・都道府県・緯度経度 を取る
 * 出力：../re-corp-map-work/ur/danchi.json  [{url,name,pref,lat,lng}]  （2秒おき・再開可）
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const W = join(import.meta.dirname, "..", "..", "..", "re-corp-map-work", "ur");
const out = join(W, "danchi.json");
const done = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : [];
const have = new Set(done.map((d) => d.url));
const pages = readFileSync(join(W, "pages.txt"), "utf8").split(/\r?\n/).filter(Boolean);
for (const u of pages) {
  if (have.has(u)) continue;
  await new Promise((r) => setTimeout(r, 2100));
  try {
    const res = await fetch(u.replace(/\.html$/, "_map.html"), { headers: { "User-Agent": "re-corp-map-ingest/0.1" } });
    if (!res.ok) { done.push({ url: u, err: res.status }); continue; }
    const h = await res.text();
    const t = h.match(/<title>([^<]*)周辺マップ（([^）]*)）/);
    const lat = h.match(/lat-data" value="([\d.]+)"/)?.[1], lng = h.match(/lng-data" value="([\d.]+)"/)?.[1];
    done.push({ url: u, name: t?.[1]?.trim(), pref: t?.[2], lat: lat ? +lat : null, lng: lng ? +lng : null });
  } catch (e) { continue; }
  if (done.length % 20 === 0) writeFileSync(out, JSON.stringify(done));
}
writeFileSync(out, JSON.stringify(done));
console.log("done", done.length, done.filter((d) => d.lat).length);
