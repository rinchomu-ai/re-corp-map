import { describe, expect, it } from "vitest";
import { cellText, detailAddress, extractRows, parseMapXml } from "../scripts/ingest/reit-portfolios";
import { parse } from "node-html-parser";

describe("J-REIT公式サイトの物件一覧の読み取り", () => {
  it("地図用データから物件名・所在地・座標を読む（position / place の両方）", () => {
    const xml = `<result><item><title>KDX八丁堀ビル</title><address>東京都中央区八丁堀四丁目5番8号</address><position>35.6739974,139.775375,16</position></item>
<item><title>ラウンドクロス一番町</title><address>東京都千代田区一番町13番地3</address><place>35.68674,139.74094,17</place></item>
<item><title>座標なし</title><position>,,16</position></item></result>`;
    expect(parseMapXml(xml)).toEqual([
      { name: "KDX八丁堀ビル", address: "東京都中央区八丁堀四丁目5番8号", lat: 35.6739974, lng: 139.775375 },
      { name: "ラウンドクロス一番町", address: "東京都千代田区一番町13番地3", lat: 35.68674, lng: 139.74094 },
    ]);
  });

  it("見出しが複数列にまたがる表でも物件名の列を合わせ、詳細ページのリンクを拾う", () => {
    const html = `<table><tr><th colspan="3">地域区分</th><th>物件名称</th><th>所在地</th></tr>
<tr><td>東</td><td>東京都</td><td>千代田区</td><td><a href="/d/1">北の丸スクエア</a></td><td>東京都千代田区</td></tr></table>`;
    expect(extractRows(html, "https://reit.example/list.html")).toEqual([{ name: "北の丸スクエア", address: "東京都千代田区", link: "https://reit.example/d/1" }]);
  });

  it("並べ替え用の重複・英字の読みをセルから除く", () => {
    expect(cellText(parse("<td>2016年9月2016年9月</td>").querySelector("td")!)).toBe("2016年9月");
    expect(cellText(parse("<td>東京都大田区tokyoota</td>").querySelector("td")!)).toBe("東京都大田区");
  });

  it("詳細ページの所在地は住居表示を優先する", () => {
    const html = `<table><tr><th>所在地（地番）</th><td>東京都品川区東五反田一丁目100番1</td></tr><tr><th>住居表示</th><td>東京都品川区東五反田一丁目2番42号</td></tr></table>`;
    expect(detailAddress(html)).toBe("東京都品川区東五反田一丁目2番42号");
  });
});

import { officialSiteFromWikitext } from "../scripts/ingest/reit-portfolios";
describe("記事から公式サイトを取る", () => {
  it("情報欄の外部リンク・{{Official website}}・外部リンク節の順に探す", () => {
    expect(officialSiteFromWikitext("{{基礎情報 会社\n| 外部リンク = https://www.example-reit.co.jp/\n}}")).toBe("https://www.example-reit.co.jp/");
    expect(officialSiteFromWikitext("本文\n== 外部リンク ==\n* {{Official website|https://reit.example.jp/}}")).toBe("https://reit.example.jp/");
    expect(officialSiteFromWikitext("== 外部リンク ==\n* [https://a.example.jp/ 公式]")).toBe("https://a.example.jp/");
    expect(officialSiteFromWikitext("リンクなし")).toBeNull();
  });
});
