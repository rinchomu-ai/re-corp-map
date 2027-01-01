/** 番地の位置のまわり40mの棟を集める（2027-01-02）。 npx tsx scripts/focus/office-tenant-near.ts ot 1/3（ob＝自社ビル、hb＝ブランド）→ ot/nr-1.json */
import { readFileSync, writeFileSync } from "node:fs";
import { fastNear } from "../lib/fastNear";
const S = process.argv[2], [p, n] = process.argv[3].split("/").map(Number), W = "../re-corp-map-work/", J = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const geo = Object.assign({}, ...[1, 2, 3].map((i) => J(`${W}opendata/${S}-g${i}.json`))) as Record<string, [string, number, number][]>, key = (a: string) => a.normalize("NFKC").replace(/\s+/g, "").replace(/[（(].*?[)）]/g, "").split(/[、,]/)[0].slice(0, 60);
const all = (J(`${W}${S}/addr.json`) as { i: number; addr: string }[]).flatMap((h) => { const g = geo[key(h.addr)]?.[0]; return g ? [{ i: h.i, lng: g[1], lat: g[2] }] : []; }).sort((a, b) => a.lng - b.lng), part = all.slice(Math.floor((all.length * (p - 1)) / n), Math.floor((all.length * p) / n));
const r = await fastNear(W + "out/japan-buildings.pmtiles", part, 40), out: Record<string, unknown> = {}; for (const q of part) out[q.i] = { lng: q.lng, lat: q.lat, near: r.get(q.i) };
writeFileSync(`${W}${S}/nr-${p}.json`, JSON.stringify(out)); console.log(S, p, "件", part.length);
