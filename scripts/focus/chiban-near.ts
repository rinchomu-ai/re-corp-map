/** 地番の代表点のまわり60mの棟を集める（2027-01-02）。 npx tsx scripts/focus/chiban-near.ts ot|mn → ../re-corp-map-work/cb/nr-<s>.json */
import { readFileSync, writeFileSync } from "node:fs";
import { fastNear } from "../lib/fastNear";
const S = process.argv[2], W = "../re-corp-map-work/cb/";
const pts = Object.entries(JSON.parse(readFileSync(`${W}pos-${S}.json`, "utf8")) as Record<string, [number, number]>).map(([i, [lng, lat]]) => ({ i: +i, lng, lat }));
const r = await fastNear("../re-corp-map-work/out/japan-buildings.pmtiles", pts, 60), out: Record<string, unknown> = {};
for (const q of pts) out[q.i] = { lng: q.lng, lat: q.lat, near: r.get(q.i) };
writeFileSync(`${W}nr-${S}.json`, JSON.stringify(out)); console.log(S, "件", pts.length);
