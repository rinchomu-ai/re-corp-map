/**
 * 建物の多い街のタイルを、サイト本体と同じ配信網に置くため、dist/bt/ に1枚ずつ書き出す（2026-12-22。npm run deploy:pages の途中で動く）
 *
 * - 元の置き場（R2 の r2.dev の URL）は1枚に0.4〜10秒かかることがあるため。読む側は src/map/fastTiles.ts
 * - 選び方：重点の街（東京23区・長崎・佐世保・品川）は全部、残りは大きい（＝建物が多く、読むのに時間のかかる）順
 * - Cloudflare Pages の1サイト2万ファイルの上限に収める（残りは元の置き場から読むので、入らなくても表示は変わらない）
 * - 本番の置き場と同じ版のタイルだけを使う（大きさが一致するファイルを探す）。なければ何もしない（元の置き場から読む）
 */
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PMTiles, tileIdToZxy, zxyToTileId, type Entry, type Header } from "pmtiles";

const DIST = process.env.DIST ?? "dist";
const OUT = "../re-corp-map-work/out";
const MAX_TILES = 2000;
const FILE_LIMIT = 19500;
/** 全部入れる街 [西, 南, 東, 北] */
const FOCUS: [number, number, number, number][] = [
  [139.66, 35.58, 139.83, 35.74], // 東京の中心部・品川
  [129.82, 32.7, 129.93, 32.83], // 長崎市の中心部
  [129.68, 33.13, 129.76, 33.2], // 佐世保市の中心部
];

const url = /^VITE_NATIONAL_TILES_URL=(.+)$/m.exec(readFileSync(".env.production", "utf8"))?.[1].trim().replace(/^["']|["']$/g, "");
if (!url) throw new Error("VITE_NATIONAL_TILES_URL がありません");
const size = Number((await fetch(url, { method: "HEAD" })).headers.get("content-length"));
const file = existsSync(OUT) ? readdirSync(OUT).filter((f) => f.endsWith(".pmtiles")).map((f) => join(OUT, f)).find((f) => statSync(f).size === size) : undefined;
if (!file) {
  console.warn("fast-tiles: 本番と同じ版の全国タイルが手元にないため、作りません（元の置き場から読むので表示は変わりませんが、遅くなります）");
  process.exit(0);
}
const fd = openSync(file, "r");
const read = (o: number, l: number) => {
  const b = Buffer.alloc(l);
  readSync(fd, b, 0, l, o);
  return b;
};
const p = new PMTiles({
  getKey: () => file,
  getBytes: async (o: number, l: number) => {
    const b = read(o, l);
    return { data: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer };
  },
});
const h: Header = await p.getHeader();
if (h.tileCompression !== 2) throw new Error("タイルの圧縮が gzip ではありません（src/map/fastTiles.ts の展開と合わない）");
const entries: Entry[] = [];
const walk = async (o: number, l: number): Promise<void> => {
  for (const e of await p.cache.getDirectory(p.source, o, l, h)) {
    if (e.runLength === 0) await walk(h.leafDirectoryOffset + e.offset, e.length);
    else entries.push(e);
  }
};
await walk(h.rootDirectoryOffset, h.rootDirectoryLength);

const tileOf = (lng: number, lat: number, z: number) => {
  const r = (lat * Math.PI) / 180;
  return [Math.floor(((lng + 180) / 360) * 2 ** z), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z)];
};
const focus = new Set<number>();
for (const [w, s, e, n] of FOCUS)
  for (const z of [13, 14]) {
    const [x0, y0] = tileOf(w, n, z);
    const [x1, y1] = tileOf(e, s, z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) focus.add(zxyToTileId(z, x, y));
  }
entries.sort((a, b) => Number(focus.has(b.tileId)) - Number(focus.has(a.tileId)) || b.length - a.length);

const bt = join(DIST, "bt");
rmSync(bt, { recursive: true, force: true });
const count = (d: string): number => readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? count(join(d, e.name)) : 1), 0);
const max = Math.max(0, Math.min(MAX_TILES, FILE_LIMIT - count(DIST)));
const v = String(size);
mkdirSync(join(bt, v), { recursive: true });
const t: Record<string, Record<string, number[]>> = {};
let bytes = 0;
const chosen = entries.slice(0, max);
for (const e of chosen) {
  const [z, x, y] = tileIdToZxy(e.tileId);
  writeFileSync(join(bt, v, `${z}-${x}-${y}.bin`), read(h.tileDataOffset + e.offset, e.length));
  ((t[z] ??= {})[x] ??= []).push(y);
  bytes += e.length;
}
writeFileSync(join(DIST, "data", "bt.json"), JSON.stringify({ v, t }));
console.log(`fast-tiles: ${chosen.length}枚・${(bytes / 1e6).toFixed(0)}MB（うち重点の街 ${chosen.filter((e) => focus.has(e.tileId)).length}枚）`);
