import { describe, expect, it } from "vitest";
import { isJvName, splitJv, splitMulti } from "../src/domain/jv";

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
  it("JV の名前かどうか", () => {
    expect(isJvName("戸田建設広成建設建設共同企業体")).toBe(true);
    expect(isJvName("戸田建設職員組合")).toBe(false);
  });
});
