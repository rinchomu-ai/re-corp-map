/**
 * 所在地・階数・延床面積が分かる物件を、測った高さ（PLATEAU）と建物の広さで地図の棟に当てる候補を出す（2027-01-01・通信なし）
 *   for i in 0 1 2 3; do npx tsx scripts/focus/place-by-height.ts $i 4 & done; wait  → setsubi/pbh-<i>.json
 * 入力：edinet/place.json（有価証券報告書）と reitweb/place.json（公式サイト）。決めるのは place-by-height-judge.mjs。手順は docs/効率的な調べ方.md 2.41
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { TileLocator } from "../lib/locate";
const W = "../re-corp-map-work/", [pi, pn] = process.argv.slice(2).map(Number), J = (f: string) => JSON.parse(readFileSync(f, "utf8"));
type P = { corp: string; name: string; fl: number | null; gfa: number | null; lng: number | null; lat: number | null; cid: string | null; lv: string; by?: string; addr: string };
const all: (P & { k: string })[] = [...Object.entries(J(W + "edinet/place.json") as Record<string, P>).map(([k, p]) => ({ ...p, k: "e|" + k })), ...(J(W + "reitweb/place.json") as (P & { s: string; id: string })[]).filter((p) => !/^(ichigo|nmf|naf|adr)$/.test(p.s)).map((p) => ({ ...p, by: "印か番地", k: "w|" + p.s + p.id }))].filter((p) => p.lng && p.lat && p.fl).sort((a, b) => a.lng! - b.lng!);
const n = Math.ceil(all.length / pn), t = await TileLocator.open(W + "out/japan-buildings.pmtiles"), PL = "public/data/plateau/", areas = J(PL + "index.json").areas as { key: string; bbox: number[] }[], cache = new Map<string, { heights?: Record<string, number>; floors?: Record<string, [number, number]> }>();
const files = (x: number, y: number) => areas.filter((a) => a.bbox[0] - 0.002 < x && a.bbox[2] + 0.002 > x && a.bbox[1] - 0.002 < y && a.bbox[3] + 0.002 > y).map((a) => { let c = cache.get(a.key); if (!c) { c = existsSync(`${PL}${a.key}.json`) ? J(`${PL}${a.key}.json`) : {}; if (cache.size > 120) cache.delete(cache.keys().next().value!); cache.set(a.key, c!); } return c!; });
const out: unknown[] = [];
for (const p of all.slice(pi * n, (pi + 1) * n)) { const F = files(p.lng!, p.lat!), near = (await t.near(p.lng!, p.lat!, 160)).slice(0, 60).filter((b) => !/garage|roof|shed|carport|hut/.test(b.building ?? "")).map((b) => { let h: number | null = null, f: number | null = null; for (const x of F) { const q = x.heights?.[b.cid]; if (q && q > 0 && q < 700) h = q; const g = x.floors?.[b.cid]?.[0]; if (g) f = g; } return [b.cid, b.name ?? null, b.levels ?? null, h ?? b.height ?? null, f, Math.round(b.area), +(b.d / 2).toFixed(1)]; }); out.push({ k: p.k, corp: p.corp, name: p.name, addr: p.addr, fl: p.fl, gfa: p.gfa, lng: p.lng, lat: p.lat, cid: p.cid, lv: p.lv, by: p.by, near }); }
await t.close(); writeFileSync(`${W}setsubi/pbh-${pi}.json`, JSON.stringify(out)); console.log(pi, out.length); process.exit(0);
