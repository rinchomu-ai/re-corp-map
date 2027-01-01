/**
 * 投資法人の公式サイトの物件（reitweb/props.json）のまわり150mの建物を、手元にためる（2027-01-01）
 *   for i in 0 1 2 3; do npx tsx scripts/focus/reit-web-near.ts $i & done; wait   → reitweb/near-<i>.json
 * 続けて node scripts/focus/reit-web-place.mjs で棟を決める。手順は docs/効率的な調べ方.md 2.38
 */
import { readFileSync, writeFileSync } from "node:fs";
import { TileLocator } from "../lib/locate";
const W = "../re-corp-map-work/", part = +process.argv[2], J = (f: string) => JSON.parse(readFileSync(f, "utf8")), t = await TileLocator.open(W + "out/japan-buildings.pmtiles");
const gk = (a: string) => a.normalize("NFKC").replace(/\s+/g, "").split(/[、,]/)[0].slice(0, 60), geo = Object.assign({}, ...[1, 2, 3].map((i) => J(`${W}opendata/reitweb-g${i}.json`)));
const pr = (J(W + "reitweb/props.json") as { s: string; id: string; lng: number | null; lat: number | null; addr: string }[]).map((p) => { const g = geo[gk(p.addr)]?.[0]; return { k: p.s + p.id, lng: p.lng ?? g?.[1], lat: p.lat ?? g?.[2] }; }).filter((p) => p.lng).sort((a, b) => a.lng - b.lng), n = Math.ceil(pr.length / 4), o: Record<string, object> = {};
for (const p of pr.slice(part * n, (part + 1) * n)) o[p.k] = { lng: p.lng, lat: p.lat, near: (await t.near(p.lng, p.lat, 300)).slice(0, 80).map((b) => ({ cid: b.cid, name: b.name, levels: b.levels, height: b.height, area: Math.round(b.area), d: b.d / 2, hut: /garage|roof|shed|carport|hut/.test(b.building ?? "") || undefined })) };
await t.close(); writeFileSync(`${W}reitweb/near-${part}.json`, JSON.stringify(o)); process.exit(0);
