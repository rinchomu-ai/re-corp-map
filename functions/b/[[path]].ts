/** /b/way-123：建物ごとの検索用ページ（src/seo/pages.ts） */
import { buildingPage, cidOf, html, notFound, seoBucket, type SeoBuilding } from "../../src/seo/pages";
import type { Ctx } from "../api/_lib";

export async function onRequestGet({ request, env }: Ctx) {
  const cid = cidOf(new URL(request.url).pathname.replace(/^\/b\//, "").replace(/\/$/, ""));
  if (!cid || !env.ASSETS) return notFound();
  const r = await env.ASSETS.fetch(new URL(`/data/seo/${seoBucket(cid)}.json`, request.url).toString());
  const b = r.ok ? ((await r.json().catch(() => ({}))) as Record<string, SeoBuilding>)[cid] : undefined;
  return b ? html(buildingPage(cid, b)) : notFound();
}
