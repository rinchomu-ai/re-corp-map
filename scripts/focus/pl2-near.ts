/** pl2 の名簿の住所位置のまわり40mの棟を集める（2027-01-02）。 npx tsx scripts/focus/pl2-near.ts hoiku → pl2/hoiku-near.json（{行番号:{lng,lat,near}}） */
import { readFileSync, writeFileSync } from "node:fs";
import { fastNear } from "../lib/fastNear";
const S = process.argv[2], W = "../re-corp-map-work/", J = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const geo = Object.assign({}, ...[1, 2].map((i) => J(`${W}pl2/${S}-g${i}.json`))) as Record<string, [string, number, number][]>;
const key = (x: { pref: string; addr: string }) => { const a = x.addr.normalize("NFKC").replace(/\s+/g, "").replace(/[（(].*?[)）]/g, "").split(/[、,]/)[0]; return (a.startsWith(x.pref) ? a : x.pref + a).slice(0, 60); };
const pts = (J(`${W}pl2/${S}.json`) as { pref: string; addr: string }[]).flatMap((h, i) => { const g = geo[key(h)]?.[0]; return g ? [{ i, lng: g[1], lat: g[2] }] : []; }).sort((a, b) => a.lng - b.lng);
const r = await fastNear(W + "out/japan-buildings.pmtiles", pts, 40), out: Record<string, unknown> = {};
for (const q of pts) out[q.i] = { lng: q.lng, lat: q.lat, near: r.get(q.i) };
writeFileSync(`${W}pl2/${S}-near.json`, JSON.stringify(out)); console.log(S, "位置あり", pts.length);
