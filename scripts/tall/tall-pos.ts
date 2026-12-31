/** 実測で40m超の建物の位置と大きさ（coverage.mjs が、1つの建物が細かく分かれた形をまとめるのに使う）。npx tsx scripts/tall/tall-pos.ts */
import { open } from "node:fs/promises";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
const PL = "public/data/plateau/", n = 2 ** 14;
const fix = new Set<string>(JSON.parse(readFileSync("public/data/heights/fix.json", "utf8")).cids);
const boxes = new Map<string, number[]>((JSON.parse(readFileSync(PL + "index.json", "utf8")).areas as { key: string; bbox: number[] }[]).map((a) => [a.key, a.bbox]));
const tall = new Set<string>(), tiles = new Set<string>();
const X = (l: number) => Math.floor(((l + 180) / 360) * n), Y = (l: number) => Math.floor(((1 - Math.asinh(Math.tan((l * Math.PI) / 180)) / Math.PI) / 2) * n);
for (const f of readdirSync(PL)) {
  if (!f.endsWith(".json") || f === "index.json") continue;
  const j = JSON.parse(readFileSync(PL + f, "utf8"));
  const t = Object.entries((j.heights ?? {}) as Record<string, number>).filter(([c, h]) => h > 40 && h < 700 && !fix.has(c));
  if (!t.length) continue;
  for (const [c] of t) tall.add(c);
  const [w, s, e, nn] = j.bbox ?? boxes.get(f.slice(0, -5)) ?? [0, 0, -1, -1];
  for (let x = X(w) - 1; x <= X(e) + 1; x++) for (let y = Y(nn) - 1; y <= Y(s) + 1; y++) tiles.add(`${x}/${y}`);
}
const file = "../re-corp-map-work/out/japan-buildings.pmtiles", fh = await open(file, "r");
const source: Source = { getKey: () => file, getBytes: async (o, l) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } };
const pm = new PMTiles(source);
const out: Record<string, [number, number, number]> = {};
for (const k of tiles) {
  const [x, y] = k.split("/").map(Number);
  const t = await pm.getZxy(14, x, y);
  if (!t?.data) continue;
  let b = Buffer.from(t.data);
  if (b[0] === 0x1f && b[1] === 0x8b) b = gunzipSync(b);
  const L = new VectorTile(new Pbf(b)).layers.building;
  for (let i = 0; i < (L?.length ?? 0); i++) {
    const f = L.feature(i), c = String(f.properties.cid ?? "");
    if (!tall.has(c)) continue;
    const r = f.loadGeometry()[0];
    if (!r?.length) continue;
    let a = 0, sx = 0, sy = 0;
    r.forEach((p, q) => ((sx += p.x), (sy += p.y), (a += p.x * r[(q + 1) % r.length].y - r[(q + 1) % r.length].x * p.y)));
    const m2 = (Math.abs(a) / 2) * (2446 * Math.cos(0.62) / L.extent) ** 2;
    if (out[c] && out[c][2] >= m2) continue;
    out[c] = [+(((x + sx / r.length / L.extent) / n) * 360 - 180).toFixed(6), +((Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + sy / r.length / L.extent)) / n))) * 180) / Math.PI).toFixed(6), Math.round(m2)];
  }
}
await fh.close();
writeFileSync("../re-corp-map-work/tall/pos40.json", JSON.stringify(out));
console.log({ 高い建物: tall.size, 位置あり: Object.keys(out).length, tiles: tiles.size });
