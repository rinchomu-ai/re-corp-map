/**
 * PLATEAU の CityGML の zip を丸ごと落とさず、中の建物ファイル（udx/bldg/*.gml）だけをネットから取る。
 *   npx tsx scripts/tiles/plateau-zip-bldg.ts <zip の URL> <出力フォルダ> [--jobs=6]
 *
 * 2026-12-06：静岡市の zip が 114GB、浜松市が 269GB あり（ほとんどは見た目用の画像・地形など）、
 * まるごと落とすと丸1日以上かかり、ディスク（空き 144GB）にも入らなかった。ユーザー指示「切り替えて」。
 * zip は最後に「中身の目録」があり、ファイルごとの場所がわかるので、HTTP の Range で目録と建物ファイルの部分だけを読む。
 * - 出力: 建物ファイルを1つずつ <名前>.gml.gz（zip の圧縮データに gzip の頭と尾を付けただけ。展開しないのでディスクを食わない）
 * - 途中で切れても、できたファイルは飛ばして続きから取る
 * - 読むのは scripts/tiles/plateau-citygml.ts（zip の代わりにこのフォルダを渡せる）
 */
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const [url, outDir] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const JOBS = Number(process.argv.find((a) => a.startsWith("--jobs="))?.split("=")[1] ?? 6);
if (!url || !outDir) {
  console.error("使い方: npx tsx scripts/tiles/plateau-zip-bldg.ts <zip の URL> <出力フォルダ> [--jobs=6]");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** start から end（含む）までを取る。ネットが切れても待って何度でもやり直す（30回まで） */
async function range(start: number, end: number): Promise<Buffer> {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
      if (res.status !== 206) throw new Error(`HTTP ${res.status}`);
      const b = Buffer.from(await res.arrayBuffer());
      if (b.length !== end - start + 1) throw new Error(`長さが違う ${b.length}`);
      return b;
    } catch (e) {
      if (i >= 29) throw e;
      await sleep(Math.min(60_000, 2000 * (i + 1)));
    }
  }
}

async function totalSize(): Promise<number> {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { method: "HEAD" });
      const n = Number(res.headers.get("content-length"));
      if (!res.ok || !n) throw new Error(`HTTP ${res.status}`);
      return n;
    } catch (e) {
      if (i >= 29) throw e;
      await sleep(Math.min(60_000, 2000 * (i + 1)));
    }
  }
}

type Entry = { name: string; method: number; crc: number; comp: number; size: number; offset: number };

/** 目録を読む（ZIP64 にも対応） */
async function centralDirectory(total: number): Promise<Entry[]> {
  const tailLen = Math.min(total, 1 << 17);
  const tail = await range(total - tailLen, total - 1);
  const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("zip の終わりの印が見つからない");
  let cdSize = tail.readUInt32LE(eocd + 12), cdOff = tail.readUInt32LE(eocd + 16);
  if (cdOff === 0xffffffff || cdSize === 0xffffffff) {
    const loc = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x06, 0x07]), eocd);
    if (loc < 0) throw new Error("ZIP64 の印が見つからない");
    const z64 = Number(tail.readBigUInt64LE(loc + 8));
    const rec = await range(z64, z64 + 55);
    cdSize = Number(rec.readBigUInt64LE(40));
    cdOff = Number(rec.readBigUInt64LE(48));
  }
  const cd = await range(cdOff, cdOff + cdSize - 1);
  const out: Entry[] = [];
  for (let p = 0; p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50; ) {
    const method = cd.readUInt16LE(p + 10), crc = cd.readUInt32LE(p + 16);
    let comp = cd.readUInt32LE(p + 20), size = cd.readUInt32LE(p + 24);
    const nl = cd.readUInt16LE(p + 28), el = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32);
    let offset = cd.readUInt32LE(p + 42);
    const name = cd.toString("latin1", p + 46, p + 46 + nl);
    // ZIP64 の追加欄：0xFFFFFFFF になっているものだけ、この順で入っている
    for (let q = p + 46 + nl, qe = q + el; q + 4 <= qe; ) {
      const id = cd.readUInt16LE(q), len = cd.readUInt16LE(q + 2);
      if (id === 1) {
        let r = q + 4;
        if (size === 0xffffffff) (size = Number(cd.readBigUInt64LE(r))), (r += 8);
        if (comp === 0xffffffff) (comp = Number(cd.readBigUInt64LE(r))), (r += 8);
        if (offset === 0xffffffff) offset = Number(cd.readBigUInt64LE(r));
      }
      q += 4 + len;
    }
    out.push({ name, method, crc, comp, size, offset });
    p += 46 + nl + el + cl;
  }
  return out;
}

/** zip の圧縮データ（deflate）に gzip の頭と尾を付ける */
function toGzip(e: Entry, data: Buffer): Buffer {
  if (e.method === 0) return gzipSync(data);
  if (e.method !== 8) throw new Error(`知らない圧縮方式 ${e.method}: ${e.name}`);
  const head = Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]);
  const foot = Buffer.alloc(8);
  foot.writeUInt32LE(e.crc >>> 0, 0);
  foot.writeUInt32LE(e.size % 2 ** 32, 4);
  return Buffer.concat([head, data, foot]);
}

const t0 = Date.now();
const total = await totalSize();
const entries = await centralDirectory(total);
const bldg = entries.filter((e) => /(^|\/)udx\/bldg\/[^/]+\.gml$/.test(e.name));
const bytes = bldg.reduce((s, e) => s + e.comp, 0);
console.log(`zip ${(total / 1e9).toFixed(1)}GB・中身 ${entries.length} 個のうち建物 ${bldg.length} 個（圧縮 ${(bytes / 1e9).toFixed(2)}GB）`);

let next = 0, done = 0, got = 0;
async function worker() {
  while (next < bldg.length) {
    const e = bldg[next++];
    const file = join(outDir, e.name.split("/").pop()! + ".gz");
    if (existsSync(file)) {
      done++;
      continue;
    }
    // 頭（30バイト＋名前＋追加欄）の長さは目録と違うことがあるので、余分に取ってから切り出す
    const pad = 30 + 1024;
    const buf = await range(e.offset, e.offset + pad + e.comp - 1);
    if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error(`ファイルの頭が違う: ${e.name}`);
    const start = 30 + buf.readUInt16LE(26) + buf.readUInt16LE(28);
    const data = buf.subarray(start, start + e.comp);
    if (data.length !== e.comp) throw new Error(`データが足りない: ${e.name}`);
    writeFileSync(file + ".part", toGzip(e, data));
    renameSync(file + ".part", file);
    done++;
    got += e.comp;
    if (done % 50 === 0 || done === bldg.length) {
      const min = (Date.now() - t0) / 60000;
      console.log(`  ${done}/${bldg.length}（${(got / 1e9).toFixed(2)}GB・${min.toFixed(1)}分）`);
    }
  }
}
await Promise.all(Array.from({ length: JOBS }, worker));
console.log(`できた：建物ファイル ${bldg.length} 個・${((Date.now() - t0) / 60000).toFixed(1)}分`);
