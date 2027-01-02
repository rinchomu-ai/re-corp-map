/**
 * 会社の情報がある建物の位置（建物の中の点）を、手元の全国タイルの形から取る（2026-12-22）
 * 元の位置は住所・百科事典の座標のことがあり、14,378棟が30m以上ずれていて、Googleマップのリンクが違う建物に着いていた。位置のない建物も24,151棟あった
 * 建物ID（OSM の way・relation 番号）が一致したものだけ。名前や住所からの推測はしない。位置は建物の中の点（insidePoint）
 * 使い方: 4本並列 `npx tsx scripts/hints/fill-places.ts 0/4` … `3/4` のあと `npx tsx scripts/hints/fill-places.ts merge`
 *   `merge` は既にある位置を変えず、まだ無い建物だけ足す（棟ごとに分けた建物など、手で直した位置を消さないため。2026-12-23）。全部取り直すときは `merge all`
 *   いっしょに、地図の形に付いている高さ・階数・種別（OSM のタグ）を data/curated/building-tags.json に書く（{ "way/1": [高さ, 階数, 種別] }。値が何もない建物は入れない）
 *   環境変数 CIDS=<建物番号の配列の json> を付けると、その建物だけを足す（会社データにない、指摘で会社や名前が入った建物。2026-12-31）
 * 出力: data/curated/building-places.json（{ "way/1": [経度, 緯度] }）。publish.ts（会社データの位置）と build-places.ts が使う
 */
import { openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";

/** 別のプログラムが開いていると上書きが失敗する（UNKNOWN -4094）ので、一時ファイルに書いて入れ替える */
const save = (f: string, t: string) => (writeFileSync(`${f}.tmp`, t), renameSync(`${f}.tmp`, f));
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { PMTiles, tileIdToZxy, type Entry } from "pmtiles";
import { insidePoint } from "../../src/domain/insidePoint";

const FILE = process.env.TILES ?? "../re-corp-map-work/out/japan-buildings.pmtiles";
const OUT = "data/curated/building-places.json";
const TAGS = "data/curated/building-tags.json";
const num = (v: unknown) => (typeof v === "number" && v > 0 ? v : null);
const ONLY = process.env.CIDS ? (JSON.parse(readFileSync(process.env.CIDS, "utf8")) as string[]) : null;
const part = (i: number | string) => join(tmpdir(), `rcm-places-${i}.json`);
const arg = process.argv[2] ?? "";
type Tags = [number | null, number | null, string | null]; // 高さ・階数・種別
type Hit = [number, number, number, Tags]; // 経度・緯度・タイル内の形の大きさ・タグ

if (arg === "merge") {
  const best = new Map<string, Hit>();
  for (let i = 0; i < 4; i++) {
    for (const [cid, h] of Object.entries(JSON.parse(readFileSync(part(i), "utf8")) as Record<string, Hit>)) if ((best.get(cid)?.[2] ?? -1) < h[2]) best.set(cid, h);
    rmSync(part(i));
  }
  const byCid = (a: [string, unknown], b: [string, unknown]) => (a[0] < b[0] ? -1 : 1);
  const lines = (rows: [string, unknown][]) => `{\n${rows.sort(byCid).map(([cid, v]) => `${JSON.stringify(cid)}:${JSON.stringify(v)}`).join(",\n")}\n}\n`;
  const old = (process.argv[3] === "all" ? {} : JSON.parse(readFileSync(OUT, "utf8"))) as Record<string, [number, number]>;
  const added = [...best].filter(([cid]) => !old[cid]).map(([cid, h]): [string, unknown] => [cid, [+h[0].toFixed(6), +h[1].toFixed(6)]]);
  if (added.length) save(OUT, lines([...Object.entries(old), ...added]));
  const tags = [...best].filter(([, h]) => h[3].some((v) => v !== null)).map(([cid, h]): [string, unknown] => [cid, h[3]]);
  const oldTags = ONLY ? Object.entries(JSON.parse(readFileSync(TAGS, "utf8")) as Record<string, Tags>).filter(([cid]) => !best.has(cid)) : [];
  save(TAGS, lines([...oldTags, ...tags]));
  console.log(`位置を取れた建物: ${best.size.toLocaleString()}棟（新しく足した ${added.length.toLocaleString()}棟）。高さ・階数・種別のある建物: ${tags.length.toLocaleString()}棟`);
} else {
  const [i, n] = arg.split("/").map(Number);
  const need = new Set<string>(ONLY ?? []);
  if (!ONLY) for (const f of readdirSync("public/data/hd"))
    for (const [cid] of Object.entries(JSON.parse(readFileSync(`public/data/hd/${f}`, "utf8")) as Record<string, unknown>)) need.add(cid);
  const fd = openSync(FILE, "r");
  const read = (o: number, l: number) => {
    const b = Buffer.alloc(l);
    readSync(fd, b, 0, l, o);
    return b;
  };
  const p = new PMTiles({
    getKey: () => FILE,
    getBytes: async (o: number, l: number) => {
      const b = read(o, l);
      return { data: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer };
    },
  });
  const h = await p.getHeader();
  const entries: Entry[] = [];
  const walk = async (o: number, l: number): Promise<void> => {
    for (const e of await p.cache.getDirectory(p.source, o, l, h)) {
      if (e.runLength === 0) await walk(h.leafDirectoryOffset + e.offset, e.length);
      else entries.push(e);
    }
  };
  await walk(h.rootDirectoryOffset, h.rootDirectoryLength);
  const out: Record<string, Hit> = {};
  let k = 0;
  for (const e of entries) {
    const [z, x, y] = tileIdToZxy(e.tileId);
    if (z !== h.maxZoom || k++ % n !== i) continue;
    const raw = gunzipSync(read(h.tileDataOffset + e.offset, e.length));
    if (![...raw.toString("latin1").matchAll(/(?:way|relation)\/\d+/g)].some((m) => need.has(m[0]))) continue; // 目当ての建物がないタイルは開かない
    const layer = new VectorTile(new Pbf(raw)).layers.building;
    for (let j = 0; j < (layer?.length ?? 0); j++) {
      const f = layer.feature(j);
      const cid = String(f.properties.cid ?? "");
      if (!need.has(cid)) continue;
      const [x0, y0, x1, y1] = f.bbox!();
      const size = (x1 - x0) * (y1 - y0);
      if ((out[cid]?.[2] ?? -1) >= size) continue; // タイルの境目で分かれた建物は、大きいほうの形を使う
      const at = insidePoint([f.toGeoJSON(x, y, z).geometry as never]);
      const kind = f.properties.building;
      if (at) out[cid] = [at[0], at[1], size, [num(f.properties.height), num(f.properties.levels), typeof kind === "string" && kind !== "yes" ? kind : null]];
    }
  }
  writeFileSync(part(i), JSON.stringify(out));
  console.log(`${arg}: ${Object.keys(out).length}棟`);
}
