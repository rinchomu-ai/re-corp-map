import { describe, expect, it } from "vitest";
import { poiLabel, poiPriority, rankPois } from "../src/domain/poiNames";

describe("名前のない建物の呼び名（中の施設名から）", () => {
  it("ホテルや会社の事務所が1つだけなら、その名前を建物名として使う", () => {
    expect(poiLabel([["東横INN品川駅前", "tourism=hotel"]])).toEqual({ label: "東横INN品川駅前", asName: true });
    expect(poiLabel([["株式会社テスト本社", "office=company"], ["ローソン", "shop=convenience"]])).toEqual({ label: "株式会社テスト本社", asName: true });
  });
  it("店が複数入っているだけなら「〜が入る建物」と示す（建物名とは言わない）", () => {
    expect(poiLabel([["ローソン", "shop=convenience"]])).toEqual({ label: "ローソンが入る建物", asName: false });
    expect(poiLabel([["ローソン", "shop=convenience"], ["吉野家", "amenity=fast_food"], ["くすりの福太郎", "shop=chemist"]])).toEqual({
      label: "ローソン・吉野家など3件が入る建物",
      asName: false,
    });
  });
  it("建物単位の施設が2つ以上あるときも「〜が入る建物」", () => {
    const l = poiLabel([["A社", "office=company"], ["B社", "office=company"]]);
    expect(l?.asName).toBe(false);
    expect(l?.label).toBe("A社・B社が入る建物");
  });
  it("施設がなければ null。同じ名前は1つにまとめる", () => {
    expect(poiLabel([])).toBeNull();
    expect(poiLabel(undefined)).toBeNull();
    expect(rankPois([["ローソン", "shop=convenience"], ["ローソン", "shop=convenience"]])).toHaveLength(1);
  });
  it("優先度：ホテル・病院・会社 → 銀行・診療所 → 店・飲食", () => {
    expect(poiPriority("tourism=hotel")).toBe(0);
    expect(poiPriority("amenity=bank")).toBe(1);
    expect(poiPriority("shop=convenience")).toBe(2);
  });
});
