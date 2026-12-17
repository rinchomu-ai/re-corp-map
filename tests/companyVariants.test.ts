import { describe, expect, it } from "vitest";
import { canonicalCompany } from "../src/domain/companyName";
import { isSuspectName } from "../src/domain/companyClean";

describe("会社名の書き方違いをそろえる（2026-12-15）", () => {
  it("○○建設と○○建設工業は自動ではそろえない（2026-12-17：栗本建設は奈良・大阪に別法人がある）", () => {
    expect(canonicalCompany("栗本建設")).not.toBe(canonicalCompany("栗本建設工業"));
    expect(canonicalCompany("第一建設")).not.toBe(canonicalCompany("第一建設工業"));
    expect(canonicalCompany("清水建設工業")).not.toBe(canonicalCompany("清水建設"));
  });
  it("別の会社（短い名前だけ・工務店）は混ぜない", () => {
    expect(canonicalCompany("佐藤")).not.toBe(canonicalCompany("佐藤工業"));
    expect(canonicalCompany("佐藤工務店")).not.toBe(canonicalCompany("佐藤工業"));
  });
  it("空白・中点だけの違いは同じ名前になる", () => {
    expect(canonicalCompany("長谷工コーポレ ーション")).toBe(canonicalCompany("長谷工コーポレーション"));
    expect(canonicalCompany("ニュー・オータニ")).toBe(canonicalCompany("ニューオータニ"));
  });
  it("英字だけの（）付きは本体の名前にする", () => {
    expect(canonicalCompany("ローソン （LAWSON）")).toBe("ローソン");
    expect(canonicalCompany("みずほ銀行 （Mizuho Bank, Ltd.）")).toBe("みずほ銀行");
  });
  it("画像名・HTMLコメントの混入を取る", () => {
    expect(canonicalCompany("Kagoshima.svg 鹿児島市")).toBe("鹿児島市");
    expect(canonicalCompany("池田組<!--東京の建設会社-->")).toBe("池田組");
    expect(isSuspectName("私立の場合は学校法人名 -->")).toBe(true);
    expect(isSuspectName("File:Flag of Takarazuka")).toBe(true);
  });
  it("複数の会社を区切ってつないだ名前は怪しい名前として扱う。普通の社名は触らない", () => {
    expect(isSuspectName("新日本建物・新日鉄都市開発・丸紅")).toBe(true); // 2026-12-17 丸紅など語尾のない大手も数える
    expect(isSuspectName("三菱地所・日本生命保険・丸ノ内ホテル・中央不動産")).toBe(true);
    expect(isSuspectName("京阪電気鉄道、京阪電気不動産")).toBe(true);
    expect(isSuspectName("三菱商事、三菱地所、三井物産")).toBe(true);
    expect(isSuspectName("日本ケンタッキー・フライド・チキン")).toBe(false);
    expect(isSuspectName("ドン・キホーテ")).toBe(false);
    expect(isSuspectName("三菱地所・サイモン")).toBe(false);
    expect(isSuspectName("大阪ホーム・コンサルタント")).toBe(false);
    expect(isSuspectName("積水ハウス・リート投資法人")).toBe(false);
  });
});
