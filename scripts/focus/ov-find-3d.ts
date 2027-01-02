/**
 * 店・会社の地点（ov/pts.ndjson）のうち、地図の建物に入らなかったものが、国の3Dデータ（PLATEAU）だけにある棟に入るかを調べる（2027-01-03。通信なし。docs/効率的な調べ方.md 2.88）
 *   npx tsx scripts/focus/ov-find-3d.ts --part=0/2（と 1/2） → ov/hit3d-0.ndjson。形は ov-find.ts と同じ [点の番号, cid, 名前, 種類, ㎡, 高さ]
 */
import { createReadStream, createWriteStream, readdirSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
const [pi, pn] = (process.argv.find((a) => a.startsWith("--part="))?.slice(7) ?? "0/1").split("/").map(Number), W = "../re-corp-map-work/" + (process.env.OVDIR ?? "ov") + "/";
const hit = new Set<number>();
for (const i of [0, 1, 2]) for await (const l of createInterface({ input: createReadStream(`${W}hit-${i}.ndjson`) })) hit.add(+l.slice(1, l.indexOf(",")));
const G = new Map<number, number[]>(), C = 500, cell = (x: number, y: number) => Math.floor(x * C) * 100000 + Math.floor(y * C);
let all = 0;
for await (const l of createInterface({ input: createReadStream(W + "pts.ndjson") })) {
  const m = /^\{"i":(\d+),"x":([\d.]+),"y":([\d.]+)/.exec(l);
  if (!m || hit.has(+m[1])) continue;
  const k = cell(+m[2], +m[3]), a = G.get(k);
  if (a) a.push(+m[1], +m[2], +m[3]); else G.set(k, [+m[1], +m[2], +m[3]]);
  all++;
}
const o = createWriteStream(`${W}hit3d-${pi}.ndjson`); let n = 0; const b3 = new Set<string>();
for (const f of readdirSync("public/data/plateau").filter((f) => f.endsWith("-extra.geojson")).filter((_, i) => i % pn === pi)) {
  for (const b of (JSON.parse(readFileSync("public/data/plateau/" + f, "utf8")) as { features: { properties: { id: string; h: number }; geometry: { type: string; coordinates: number[][][] | number[][][][] } }[] }).features) {
    const r = (b.geometry.type === "Polygon" ? b.geometry.coordinates[0] : b.geometry.coordinates[0][0]) as number[][]; if (!r?.length) continue;
    let x0 = 999, x1 = 0, y0 = 999, y1 = 0; for (const [x, y] of r) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    for (let X = Math.floor(x0 * C); X <= Math.floor(x1 * C); X++) for (let Y = Math.floor(y0 * C); Y <= Math.floor(y1 * C); Y++) { const a = G.get(X * 100000 + Y); if (!a) continue;
      for (let q = 0; q < a.length; q += 3) { const x = a[q + 1], y = a[q + 2]; if (x < x0 || x > x1 || y < y0 || y > y1) continue; let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; if (!c) continue;
        const kx = 111320 * Math.cos((r[0][1] * Math.PI) / 180); let ar = 0; for (let i = 0; i < r.length - 1; i++) ar += (r[i][0] - r[0][0]) * kx * ((r[i + 1][1] - r[0][1]) * 110950) - (r[i + 1][0] - r[0][0]) * kx * ((r[i][1] - r[0][1]) * 110950);
        const id = "plateau/" + b.properties.id, h = Number(b.properties.h); o.write(JSON.stringify([a[q], id, "", "yes", Math.round(Math.abs(ar) / 2), h > 0 && h < 700 ? h : null]) + "\n"); n++; b3.add(id); } }
  }
}
o.end(); console.log({ part: pi, 建物に入っていない点: all, 当たった点: n, 棟: b3.size });
