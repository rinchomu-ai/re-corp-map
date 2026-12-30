/** /area（地域の一覧）と /area/13103（市区町村ごとの建物。src/seo/pages.ts） */
import { areaIndexPage, areaPage, html, notFound, type SeoArea } from "../../src/seo/pages";
import type { Ctx } from "../api/_lib";

export async function onRequestGet({ request, env }: Ctx) {
  const code = new URL(request.url).pathname.replace(/^\/area\/?/, "").replace(/\/$/, "");
  if (!env.ASSETS || (code && !/^\d{4,5}$/.test(code))) return notFound();
  const r = await env.ASSETS.fetch(new URL("/data/seo/areas.json", request.url).toString());
  const all = r.ok ? ((await r.json().catch(() => ({}))) as Record<string, SeoArea>) : {};
  if (!code) return html(areaIndexPage(Object.entries(all).map(([c, a]) => [c, a.name, a.b.length])));
  return all[code] ? html(areaPage(code, all[code])) : notFound();
}
