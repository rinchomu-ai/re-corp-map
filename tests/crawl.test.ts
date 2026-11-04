import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import { extractFromHtml, extractFromTables, splitNameCell } from "../scripts/ingest/crawl-portfolios";
import { readXlsx } from "../scripts/lib/xlsx";

describe("物件一覧の読み取り", () => {
  it("一覧表（物件名・所在地の列）", () => {
    const r = extractFromTables([[["No", "物件名", "所在地", "取得価格"], ["1", "サンプルビル", "東京都港区芝五丁目1番1号", "100"], ["2", "テストタワー", "大阪府大阪市北区梅田1-2-3", "200"]]]);
    expect(r).toEqual([
      { name: "サンプルビル", address: "東京都港区芝五丁目1番1号" },
      { name: "テストタワー", address: "大阪府大阪市北区梅田1-2-3" },
    ]);
  });
  it("「物件名 所在地」が1マスの一覧は名前だけ取り出す", () => {
    expect(splitNameCell("2新宿三井ビルディング東京都新宿区都心５区")).toBe("新宿三井ビルディング");
    const r = extractFromTables([[["物件名 所在地", "取得時期", "面積"], ["1Aビル東京都港区", "2020", "1"], ["2Bタワー大阪市北区", "2021", "2"], ["3Cビル東京都中央区", "2022", "3"], ["合計", "", ""]]]);
    expect(r.map((x) => x.name)).toEqual(["Aビル", "Bタワー", "Cビル"]);
  });
  it("会社概要の表（本店所在地）は物件として取らない", () => {
    const html = "<table><tr><th>商号</th><td>サンプル投資法人</td></tr><tr><th>所在地</th><td>東京都千代田区丸の内1-1-1</td></tr><tr><th>設立</th><td>2001年</td></tr></table>";
    expect(extractFromHtml(html)).toEqual([]);
  });
  it("物件詳細の項目表（物件名・所在地）", () => {
    const html = "<table><tr><th>物件名称</th><td>サンプルビル</td></tr><tr><th>所在地</th><td>東京都港区芝5-1-1</td></tr></table>";
    expect(extractFromHtml(html)).toEqual([{ name: "サンプルビル", address: "東京都港区芝5-1-1" }]);
  });
});

/** テスト用の最小 xlsx（ZIP）を作る */
function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(content));
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(Buffer.byteLength(content), 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(Buffer.byteLength(content), 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    parts.push(local, nameBuf, data);
    central.push(cen, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

describe("Excel（.xlsx）の読み取り", () => {
  it("共有文字列とセル位置を保って表にする", () => {
    const buf = zip({
      "xl/sharedStrings.xml": "<sst><si><t>物件名</t></si><si><t>所在地</t></si><si><t>サンプルビル</t></si><si><t>東京都港区芝5-1-1</t></si></sst>",
      "xl/worksheets/sheet1.xml":
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2" t="s"><v>3</v></c></row></sheetData></worksheet>',
    });
    const sheets = readXlsx(buf);
    expect(sheets[0]).toEqual([
      ["物件名", "", "所在地"],
      ["サンプルビル", "", "東京都港区芝5-1-1"],
    ]);
    expect(extractFromTables(sheets)).toEqual([{ name: "サンプルビル", address: "東京都港区芝5-1-1" }]);
  });
});
