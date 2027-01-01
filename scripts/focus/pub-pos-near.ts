/** pub-pos の番地の位置のまわり40mの棟を集める（2027-01-02）。 npx tsx scripts/focus/pub-pos-near.ts 1/3 → pp/near1.json（{住所:{lng,lat,near}}） */
import { readFileSync, writeFileSync } from "node:fs";
import { fastNear } from "../lib/fastNear";
const W = "../re-corp-map-work/", [n, m] = process.argv[2].split("/").map(Number), K = Number(process.argv[3] ?? 0); // 2つ目に3と書くと g4〜6 → near4〜6
const g = Object.assign({}, ...[1, 2, 3].map((i) => JSON.parse(readFileSync(`${W}pp/g${i + K}.json`, "utf8")))) as Record<string, [string, number, number][]>;
const all = Object.entries(g).map(([i, v]) => ({ i, lng: v[0][1], lat: v[0][2] })).sort((a, b) => a.lng - b.lng), s = Math.ceil(all.length / m), pts = all.slice((n - 1) * s, n * s);
const r = await fastNear(W + "out/japan-buildings.pmtiles", pts as never, 40), out: Record<string, unknown> = {};
for (const q of pts) out[q.i] = { lng: q.lng, lat: q.lat, near: (r as unknown as Map<string, unknown>).get(q.i) ?? [] };
writeFileSync(`${W}pp/near${n + K}.json`, JSON.stringify(out)); console.log(n, "位置", pts.length);
