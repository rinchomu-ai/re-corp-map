/**
 * 神保町駅周辺の「関係が薄い建物」を建物名でウィキペディアの記事を引き、情報欄（施工・設計・所有者・運営など）を pending 形式で出す
 *   npx tsx scripts/focus/area-jimbocho-jawiki.ts <出力.json>
 * 入力: data/focus/area-jimbocho-gaps.json（scripts/focus/area-jimbocho-gaps.mjs の出力）
 * 出力: merge-research.mjs が読める形（すべて「未確認（ウィキペディア情報欄）」）
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { companiesFromField, FIELD_ROLE, infoboxFields } from "../lib/infobox";
import { nameVariants } from "./jawiki-by-name";

const ROOT = join(import.meta.dirname, "..", "..");
const UA = `${process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1"} (low-volume infobox read)`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ROLES = new Set(["developer", "owner", "operator", "property_manager", "general_contractor", "designer"]);
const rows = JSON.parse(readFileSync(join(ROOT, "data/focus/area-jimbocho-gaps.json"), "utf8")).gaps as { cid: string; name: string | null; lng: number; lat: number; roles: Record<string, string[]> }[];
const dist = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) * 111;
async function api(body: string) {
  for (let i = 1; i <= 5; i++) {
    try {
      const res = await fetch("https://ja.wikipedia.org/w/api.php", { method: "POST", headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" }, body: `format=json&formatversion=2&${body}` });
      if (res.ok) return res.json();
    } catch {}
    await sleep(i * 20000);
  }
  throw new Error("jawiki API failed");
}
const lookups: { cid: string; title: string; row: (typeof rows)[number] }[] = [];
for (const r of rows.filter((r) => r.name)) for (const v of nameVariants(r.name!)) lookups.push({ cid: r.cid, title: v, row: r });
const pages = new Map<string, { title: string; text: string; coord: [number, number] | null }>();
const titles = [...new Set(lookups.map((l) => l.title))];
for (let i = 0; i < titles.length; i += 20) {
  const batch = titles.slice(i, i + 20);
  const j = await api(`action=query&prop=revisions|coordinates&rvprop=content&rvslots=main&redirects=1&titles=${encodeURIComponent(batch.join("|"))}`);
  const to = new Map<string, string>();
  for (const r of [...(j.query.normalized ?? []), ...(j.query.redirects ?? [])]) to.set(r.from, r.to);
  const byTitle = new Map<string, any>();
  for (const p of j.query.pages) byTitle.set(p.title, p);
  for (const t of batch) {
    let x = t;
    for (let k = 0; k < 3 && to.has(x); k++) x = to.get(x)!;
    const p = byTitle.get(x);
    const text = p?.revisions?.[0]?.slots.main.content;
    if (!p || !text || /\{\{\s*(aimai|曖昧さ回避|Aimai)/i.test(text)) continue;
    pages.set(t, { title: p.title, text, coord: p.coordinates?.[0] ? [p.coordinates[0].lon, p.coordinates[0].lat] : null });
  }
  await sleep(1200);
}
const out: Record<string, any> = {};
for (const l of lookups) {
  if (out[l.cid]) continue;
  const pg = pages.get(l.title);
  if (!pg) continue;
  if (pg.coord && dist(pg.coord, [l.row.lng, l.row.lat]) > 1.5) continue;
  const url = `https://ja.wikipedia.org/wiki/${encodeURIComponent(pg.title)}`;
  const rels: any[] = [];
  for (const [k, v] of infoboxFields(pg.text)) {
    const fr = FIELD_ROLE.find((f) => f.re.test(k));
    if (!fr || !ROLES.has(fr.role)) continue;
    for (const c of companiesFromField(v))
      if (!l.row.roles[fr.role]?.includes(c.name) && !rels.some((r) => r.role === fr.role && r.company === c.name))
        rels.push({ role: fr.role, company: c.name, source_url: url, note: `未確認（ウィキペディア「${pg.title}」の情報欄「${k}」${pg.coord ? "。記事座標が近いことを確認" : "。記事に座標なし"}）` });
  }
  if (rels.length) out[l.cid] = { name: l.row.name, relations: rels };
}
writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
console.log({ 記事: new Set([...pages.values()].map((p) => p.title)).size, 建物: Object.keys(out).length, 関係: Object.values(out).reduce((a: number, b: any) => a + b.relations.length, 0) });
for (const [cid, b] of Object.entries(out)) console.log(cid, b.name, b.relations.map((r: any) => `${r.role}:${r.company}`).join(", "));
