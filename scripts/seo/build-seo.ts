/**
 * 公開する dist に、検索用ページの元データ（dist/data/seo/）と sitemap.xml・robots.txt を作る（npm run deploy:pages の途中で動く）
 * 載せる建物は、data/curated/seo-pages.json に住所を覚えてあるもの（scripts/seo/select.ts）のうち、今も条件に合うものだけ
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { SEO_BUCKETS, SITE, seoBucket, slugOf, type SeoArea, type SeoBuilding } from "../../src/seo/pages";
import { MAX_PAGES, heightsOf, pick } from "./pick";

const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const places = read("data/curated/seo-pages.json").pages as Record<string, [string, string]>;
const muni = read("public/data/muni.json") as Record<string, string>;
const tags = read("data/curated/building-tags.json") as Record<string, [number | null, number | null, string | null]>;
const heights = heightsOf();
const code = (c: string) => String(Number(c));
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
const list = pick().filter((p) => places[p.cid] && muni[code(places[p.cid][0])]).slice(0, MAX_PAGES);
if (list.length < 50) throw new Error(`検索用ページが ${list.length} 件しかありません`);

const areas: Record<string, SeoArea> = {};
const byGc = new Map<string, typeof list>();
const gcOf = (p: (typeof list)[number]) => p.items.find((i) => i.role === "general_contractor")?.company;
for (const p of list) {
  const m = code(places[p.cid][0]);
  (areas[m] ??= { name: muni[m], b: [] }).b.push([p.cid, p.name, heights[p.cid] ?? null]);
  const g = gcOf(p);
  if (g) byGc.set(g, [...(byGc.get(g) ?? []), p]);
}
for (const a of Object.values(areas)) a.b.sort((x, y) => (y[2] ?? 0) - (x[2] ?? 0) || x[1].localeCompare(y[1], "ja"));
const out: Record<string, SeoBuilding>[] = Array.from({ length: SEO_BUCKETS }, () => ({}));
for (const p of list) {
  const [mc, town] = places[p.cid], m = code(mc);
  const d = (q: { at: [number, number] }) => Math.hypot((q.at[0] - p.at[0]) * 0.82, q.at[1] - p.at[1]);
  const top = (l: typeof list, n: number) => l.filter((q) => q !== p).map((q) => [d(q), q] as const).sort((a, b) => a[0] - b[0]).slice(0, n);
  const c = [...new Map(p.items.map((i) => [`${i.role}|${i.company}`, [i.role, i.company, host(i.reference_urls![0])] as [string, string, string]])).values()];
  const g = gcOf(p);
  out[seoBucket(p.cid)][p.cid] = {
    n: p.name, at: p.at, m, a: muni[m] + town, c,
    ...(heights[p.cid] ? { h: heights[p.cid] } : {}),
    ...(tags[p.cid]?.[1] ? { f: tags[p.cid][1]! } : {}),
    ...(p.year ? { y: p.year } : {}),
    near: top(list, 8).filter(([x]) => x < 0.03).map(([, q]) => [q.cid, q.name]),
    ...(g ? { same: top(byGc.get(g)!, 6).map(([, q]) => [q.cid, q.name] as [string, string]) } : {}),
  };
}
mkdirSync("dist/data/seo", { recursive: true });
out.forEach((b, i) => writeFileSync(`dist/data/seo/${i}.json`, JSON.stringify(b)));
const sorted = Object.fromEntries(Object.entries(areas).map(([k, v]) => [`k${k.padStart(5, "0")}`, [k, v] as const]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, v]) => [v[0], v[1]]));
writeFileSync("dist/data/seo/areas.json", JSON.stringify(sorted));
const urls = ["/", "/area", ...Object.keys(areas).map((k) => `/area/${k}`), ...list.map((p) => `/b/${slugOf(p.cid)}`)];
writeFileSync("dist/sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${SITE}${u}</loc></url>`).join("\n")}\n</urlset>\n`);
writeFileSync("dist/robots.txt", `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${SITE}/sitemap.xml\n`);
console.log(`検索用ページ: 建物 ${list.length.toLocaleString()}件・地域 ${Object.keys(areas).length}件`);
