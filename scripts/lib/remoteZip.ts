/**
 * 大きな zip（数GB）を全部ダウンロードせず、HTTP の Range で目次と必要なファイルだけ読む（2026-12-03）
 * PLATEAU の CityGML（東京23区 2022年度は 5.8GB）から建物のファイルだけを取るのに使う。zip64 にも対応
 */
import { inflateRawSync } from "node:zlib";

export interface ZipEntry {
  name: string;
  method: number;
  csize: number;
  size: number;
  offset: number;
}

async function range(url: string, start: number, end: number): Promise<Buffer> {
  for (let t = 0; ; t++) {
    try {
      const r = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
      if (r.status !== 206) throw new Error(`Range ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (t >= 4) throw e;
      await new Promise((res) => setTimeout(res, 3000 * (t + 1)));
    }
  }
}

export async function listZip(url: string): Promise<{ size: number; entries: ZipEntry[] }> {
  const head = await fetch(url, { method: "HEAD" });
  const size = Number(head.headers.get("content-length"));
  const tail = await range(url, Math.max(0, size - 70000), size - 1);
  const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("zip の終わりが見つからない");
  let cdSize = tail.readUInt32LE(eocd + 12);
  let cdOff = tail.readUInt32LE(eocd + 16);
  if (cdOff === 0xffffffff || cdSize === 0xffffffff) {
    const loc = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x06, 0x07]));
    const z64 = Number(tail.readBigUInt64LE(loc + 8));
    const rec = await range(url, z64, z64 + 56 - 1);
    cdSize = Number(rec.readBigUInt64LE(40));
    cdOff = Number(rec.readBigUInt64LE(48));
  }
  const cd = await range(url, cdOff, cdOff + cdSize - 1);
  const entries: ZipEntry[] = [];
  for (let p = 0; p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50; ) {
    const method = cd.readUInt16LE(p + 10);
    let csize = cd.readUInt32LE(p + 20), usize = cd.readUInt32LE(p + 24);
    const nl = cd.readUInt16LE(p + 28), xl = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32);
    let offset = cd.readUInt32LE(p + 42);
    const flags = cd.readUInt16LE(p + 8);
    const name = cd.subarray(p + 46, p + 46 + nl).toString(flags & 0x800 ? "utf8" : "latin1");
    // zip64 の追加情報
    let x = p + 46 + nl;
    const xe = x + xl;
    while (x + 4 <= xe) {
      const id = cd.readUInt16LE(x), len = cd.readUInt16LE(x + 2);
      if (id === 1) {
        let q = x + 4;
        if (usize === 0xffffffff) (usize = Number(cd.readBigUInt64LE(q))), (q += 8);
        if (csize === 0xffffffff) (csize = Number(cd.readBigUInt64LE(q))), (q += 8);
        if (offset === 0xffffffff) offset = Number(cd.readBigUInt64LE(q));
      }
      x += 4 + len;
    }
    entries.push({ name, method, csize, size: usize, offset });
    p += 46 + nl + xl + cl;
  }
  return { size, entries };
}

/** 1つのファイルを読み出す（無圧縮か deflate） */
export async function readEntry(url: string, e: ZipEntry): Promise<Buffer> {
  const lh = await range(url, e.offset, e.offset + 30 + 1024 - 1);
  const start = e.offset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
  const data = e.csize ? await range(url, start, start + e.csize - 1) : Buffer.alloc(0);
  return e.method === 0 ? data : inflateRawSync(data);
}
