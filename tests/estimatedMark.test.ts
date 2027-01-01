import { describe, expect, it } from "vitest";
import { hintSourceLabel, isEstimatedItem } from "../src/domain/hints";

// 位置から推した情報に「推定」の印が付くこと（2027-01-02：自社ビル・管理組合・施工実績の一部に印が付いていなかった）
const mark = (note: string) => isEstimatedItem({ source: "research", flags: [`個別調査（2027-01-02、公開資料から。人の確認前）：${note}`] } as never);
describe("推定の印", () => {
  it("位置・階数・高さなどから推したものには付く", () => {
    expect(mark("会社名と同じ名前の「田中ビル」（東京都…）に本店があるため、自社ビルと推定。登記での確認はしていない。未確認")).toBe(true);
    expect(mark("建物の管理組合（法人番号の所在地「東京都…」）。建物は住所の位置・高さ・広さからの推定・未確認")).toBe(true);
    expect(mark("施工実績「第一三木ビル」。所在地と、位置・階数・高さから、この建物と推定。未確認")).toBe(true);
    expect(mark("有価証券報告書 10ページ「○○ビル」の欄。（建物は、同じ建物名の本店所在地「東京都…」と位置・階数・高さから判断・未確認）")).toBe(true);
  });
  it("資料にその建物の名前で書いてあるものには付かない", () => {
    expect(mark("施工実績「田村駒大阪本社ビル」。会社の登記などの所在地と、地図の建物名から、この建物と判断。未確認")).toBe(false);
    expect(mark("建物の管理組合（法人番号の所在地「東京都…」）。名前と位置で対応・未確認")).toBe(false);
  });
});

describe("情報源の表示名", () => {
  it("ウィキペディアのURLがないものを「ウィキペディア」と出さない", () => {
    expect(hintSourceLabel({ source: "jawiki", reference_urls: ["https://www.openstreetmap.org/way/1"] })).toBe("建物名などから推定");
    expect(hintSourceLabel({ source: "jawiki", reference_urls: ["https://ja.wikipedia.org/wiki/A"] })).toBe("ウィキペディア");
    expect(hintSourceLabel({ source: undefined, reference_urls: [] })).toBe("Wikidata");
  });
});
