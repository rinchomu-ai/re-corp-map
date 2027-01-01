/**
 * 「○○本社ビル」の施工実績（hq/hq.json）を、本店所在地の位置から地図の建物に当てる（2027-01-01）
 *   npx tsx scripts/focus/hq-works-place.ts geo   … 住居番号で出ない住所だけ、国土地理院の住所検索（1秒1件）→ hq/ll.json
 *   後ろに setsubi を付けると、報告書のビル（setsubi/addr.json）を同じやり方で調べる
 *   npx tsx scripts/focus/hq-works-place.ts       … hq/near.json（まわりの棟と測った高さ）。決めるのは hq-works-judge.mjs
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Geocoder, TileLocator } from "../lib/locate";
const W = "../re-corp-map-work/", J = (f: string) => JSON.parse(readFileSync(f, "utf8")), SET = process.argv.find((a) => a === "setsubi" || /^gc\d+$/.test(a)), D = W + (SET ? SET + "/ad-" : "hq/"), G = SET ? SET + "-g" : "hq-g", hq = J(W + (SET ? SET + "/addr.json" : "hq/hq.json")) as { i: number; pref: string; addr: string }[];
if (process.argv[2] === "geo") {
  const geo = Object.assign({}, ...[1, 2, 3].map((i) => J(`${W}opendata/${G}${i}.json`))) as Record<string, [string, number, number][]>, key = (a: string) => a.normalize("NFKC").replace(/\s+/g, "").replace(/[（(].*?[)）]/g, "").split(/[、,]/)[0].slice(0, 60);
  const g = new Geocoder("data/ingest/geocode-cache.json"), out: Record<string, [number, number, string]> = {}; let n = 0;
  for (const h of hq) { const a = geo[key(h.addr)]?.[0]; if (a) { out[h.i] = [a[1], a[2], "住居番号"]; continue; } const q = await g.locate(h.addr.normalize("NFKC")); n++; if (n % 100 === 0) { g.save(); console.log(n); } if (q) out[h.i] = [q[0], q[1], "番地検索"]; }
  g.save(); writeFileSync(D + "ll.json", JSON.stringify(out)); console.log("問い合わせ", n, "位置あり", Object.keys(out).length); process.exit(0);
}
const ll = J(D + "ll.json") as Record<string, [number, number, string]>, PL = "public/data/plateau/", areas = J(PL + "index.json").areas as { key: string; bbox: number[] }[], cache = new Map<string, { heights?: Record<string, number>; floors?: Record<string, [number, number]> }>();
const t = await TileLocator.open(W + "out/japan-buildings.pmtiles"), out: Record<string, unknown> = {};
for (const h of hq) { const p = ll[h.i]; if (!p) continue; const [x, y] = p, F = areas.filter((a) => a.bbox[0] - 0.002 < x && a.bbox[2] + 0.002 > x && a.bbox[1] - 0.002 < y && a.bbox[3] + 0.002 > y).map((a) => { let c = cache.get(a.key); if (!c) { c = existsSync(`${PL}${a.key}.json`) ? J(`${PL}${a.key}.json`) : {}; cache.set(a.key, c!); } return c!; });
  out[h.i] = { lng: x, lat: y, by: p[2], near: (await t.near(x, y, 160)).slice(0, 50).filter((b) => !/garage|roof|shed|carport|hut/.test(b.building ?? "")).map((b) => { let m: number | null = null, f: number | null = null; for (const q of F) { const v = q.heights?.[b.cid]; if (v && v > 0 && v < 700) m = v; const g = q.floors?.[b.cid]?.[0]; if (g) f = g; } return [b.cid, b.name ?? null, b.levels ?? null, m ?? b.height ?? null, f, Math.round(b.area), +(b.d / 2).toFixed(1)]; }) }; }
await t.close(); writeFileSync(D + "near.json", JSON.stringify(out)); console.log("件", Object.keys(out).length); process.exit(0);
