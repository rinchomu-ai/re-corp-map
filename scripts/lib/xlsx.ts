/**
 * .xlsx（Office Open XML）の最小限の読み取り。外部ライブラリを使わず、Node 標準の zlib だけで
 * ZIP を展開し、共有文字列とシートの表を「行×セルの文字列」として返す。数式・書式は扱わない。
 * 信頼できないファイルを読むため、展開サイズとシート数に上限を設ける。
 */
import { inflateRawSync } from "node:zlib";

const MAX_ENTRY = 30 * 1024 * 1024;

function unzip(buf: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  // 中央ディレクトリの終端（EOCD）を後ろから探す
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error("not a zip");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && n < 2000; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nlen);
    p += 46 + nlen + elen + clen;
    if (usize > MAX_ENTRY || !/^xl\/(sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(name)) continue;
    const lnlen = buf.readUInt16LE(local + 26);
    const lelen = buf.readUInt16LE(local + 28);
    const data = buf.subarray(local + 30 + lnlen + lelen, local + 30 + lnlen + lelen + csize);
    files.set(name, method === 8 ? inflateRawSync(data, { maxOutputLength: MAX_ENTRY }) : Buffer.from(data));
  }
  return files;
}

const unxml = (s: string) =>
  s.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** シートごとの表（行の配列。各行はセル文字列の配列で、列位置を保つ） */
export function readXlsx(buf: Buffer, maxSheets = 6): string[][][] {
  const files = unzip(buf);
  const ss = files.get("xl/sharedStrings.xml")?.toString("utf8") ?? "";
  const strings = [...ss.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unxml(m[1]).trim());
  const sheets: string[][][] = [];
  const names = [...files.keys()].filter((k) => k.startsWith("xl/worksheets/")).sort().slice(0, maxSheets);
  for (const name of names) {
    const xml = files.get(name)!.toString("utf8");
    const rows: string[][] = [];
    for (const r of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const row: string[] = [];
      for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const col = [...c[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        const v = /<v>([\s\S]*?)<\/v>/.exec(c[3] ?? "")?.[1];
        const inline = /<is>([\s\S]*?)<\/is>/.exec(c[3] ?? "")?.[1];
        const val = /t="s"/.test(c[2]) && v !== undefined ? strings[Number(v)] ?? "" : inline ? unxml(inline) : v ? unxml(v) : "";
        row[col] = val.replace(/\s+/g, " ").trim();
      }
      rows.push(Array.from(row, (x) => x ?? ""));
    }
    sheets.push(rows);
  }
  return sheets;
}
