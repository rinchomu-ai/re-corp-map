import { describe, expect, it } from "vitest";
import { poiLabel, poiPriority, rankPois } from "../src/domain/poiNames";

describe("名前のない建物の呼び名（中の施設名から）", () => {
  it("ホテルや会社の事務所が1つだけなら、その名前を建物名として使う", () => {
    expect(poiLabel([["東横INN品川駅前", "tourism=hotel"]])).toEqual({ label: "東横INN品川駅前", asName: true });
    expect(poiLabel([["テスト病院", "amenity=hospital"], ["ローソン", "shop=convenience"]])).toEqual({ label: "テスト病院", asName: true });
  });
  it("店が複数入っているだけなら「〜が入る建物」と示す（建物名とは言わない）", () => {
    expect(poiLabel([["ローソン", "shop=convenience"]])).toEqual({ label: "ローソンが入る建物", asName: false });
    expect(poiLabel([["ローソン", "shop=convenience"], ["吉野家", "amenity=fast_food"], ["くすりの福太郎", "shop=chemist"]])).toEqual({
      label: "ローソン・吉野家など3件が入る建物",
      asName: false,
    });
  });
  it("保育園・会社の事務所などはテナントなので建物名にしない", () => {
    expect(poiLabel([["テスト保育園", "amenity=kindergarten"]])).toEqual({ label: "テスト保育園が入る建物", asName: false });
    expect(poiLabel([["カシオ計算機株式会社", "office=company"]])).toEqual({ label: "カシオ計算機株式会社が入る建物", asName: false });
  });
  it("建物単位の施設が2つ以上あるときも「〜が入る建物」", () => {
    const l = poiLabel([["Aホテル", "tourism=hotel"], ["B病院", "amenity=hospital"]]);
    expect(l?.asName).toBe(false);
    expect(l?.label).toBe("Aホテル・B病院が入る建物");
  });
  it("施設がなければ null。同じ名前は1つにまとめる", () => {
    expect(poiLabel([])).toBeNull();
    expect(poiLabel(undefined)).toBeNull();
    expect(rankPois([["ローソン", "shop=convenience"], ["ローソン", "shop=convenience"]])).toHaveLength(1);
  });
  it("優先度：ホテル・病院・会社 → 銀行・診療所 → 店・飲食", () => {
    expect(poiPriority("tourism=hotel")).toBe(0);
    expect(poiPriority("amenity=bank")).toBe(1);
    expect(poiPriority("office=company")).toBe(1);
    expect(poiPriority("shop=convenience")).toBe(2);
  });
});

describe("資料の物件名（name:出典）", () => {
  it("中の施設より優先して建物名にし、出典を返す", () => {
    expect(poiLabel([["セブン-イレブン", "shop=convenience"], ["パークハウス〇〇", "name:マンションナビ"]])).toEqual({ label: "パークハウス〇〇", asName: true, source: "マンションナビ" });
  });
});
