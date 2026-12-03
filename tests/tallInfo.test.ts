import { describe, expect, it } from "vitest";
import { tallInfoText } from "../src/domain/tallInfo";
import { poiLabel } from "../src/domain/poiNames";

describe("高い建物の名前と情報（東京23区の30m以上・2026-12-03）", () => {
  it("階数・完成年・設計者を短い文にする（ないものは出さない）", () => {
    expect(tallInfoText({ floors: 55, year: "1974", architect: "日本設計", qid: "Q1", name: "新宿三井ビルディング" })).toBe("55階・1974年完成・開業・設計 日本設計");
    expect(tallInfoText({ floors: null, year: null, architect: "林昌二", qid: "Q2", name: "中野サンプラザ" })).toBe("設計 林昌二");
  });
  it("位置から付けた名前は、出典つきの建物名として出る", () => {
    expect(poiLabel([["東京ミッドタウン日比谷", "name:PLATEAU"]])).toEqual({ label: "東京ミッドタウン日比谷", asName: true, source: "PLATEAU" });
    expect(poiLabel([["中野ツインマークタワー", "name:地図の重なる建物"], ["ローソン", "shop=convenience"]])?.source).toBe("地図の重なる建物");
  });
});
