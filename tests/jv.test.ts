import { describe, expect, it } from "vitest";
import { isJvName, isSingleDotName, splitJv, splitMulti } from "../src/domain/jv";

const known = new Set(["戸田建設", "広成建設", "鹿島建設"]);
describe("JV の分割", () => {
  it("区切りがあれば会社ごとに分ける", () => {
    expect(splitJv("鹿島・戸田建設共同企業体", known)).toEqual(["鹿島", "戸田建設"]);
    expect(splitJv("株式会社鹿島建設・戸田建設特定建設工事共同企業体", known)).toEqual(["鹿島建設", "戸田建設"]);
  });
  it("区切りがなくても知っている会社名で切れれば分ける", () => {
    expect(splitJv("戸田建設広成建設建設共同企業体", known)).toEqual(["戸田建設", "広成建設"]);
  });
  it("切れないもの・1社だけのものは null", () => {
    expect(splitJv("謎の会社共同企業体", known)).toBeNull();
    expect(splitJv("戸田建設共同企業体", known)).toEqual(["戸田建設"]);
    expect(splitJv("謎の会社共同事業体", known)).toBeNull();
    expect(splitJv("戸田建設", known)).toBeNull();
  });
  it("「A・B」の複数社は、全部知っている会社のときだけ分ける", () => {
    expect(splitMulti("戸田建設・広成建設", known)).toEqual(["戸田建設", "広成建設"]);
    expect(splitMulti("戸田建設・謎の会社", known)).toBeNull();
    expect(splitMulti("F・H株式会社", known)).toBeNull();
  });
  it("「・」の入った1社の名前は、前後が知っている名前でも分けない", () => {
    const k = new Set(["セブン-イレブン", "ジャパン", "ニシザワ", "ホールディングス", "ローソン", "ユナイテッドシネマ"]);
    expect(splitMulti("セブン-イレブン・ジャパン", k)).toBeNull();
    expect(splitMulti("株式会社ニシザワ・ホールディングス", k)).toBeNull();
    for (const n of ["ローソン・ユナイテッドシネマ", "カルチュア・コンビニエンス・クラブ", "公益財団法人松山市文化・スポーツ振興財団", "池原義郎・建築設計事務所", "虎ノ門・麻布台地区市街地再開発組合"]) expect(isSingleDotName(n)).toBe(true);
    for (const n of ["アパホーム・アパマンション", "三菱地所設計・鹿島建設", "株式会社大林組・鹿島建設", "トヨタホーム・名古屋菱重興産", "長谷工コーポレーション、大成有楽不動産", "高知県・高知市", "日本管財住宅管理・プレサンスコミュニティ"]) expect(isSingleDotName(n)).toBe(false);
  });
  it("JV の名前かどうか", () => {
    expect(isJvName("戸田建設広成建設建設共同企業体")).toBe(true);
    expect(isJvName("戸田建設職員組合")).toBe(false);
  });
});
