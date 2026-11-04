import { describe, expect, it } from "vitest";
import { normalizeText, search } from "../src/domain/search";
import { building, company } from "./fixtures";

const data = {
  buildings: [
    building("1", { name: "サンプルタワー", aliases: ["旧サンプルビル"], address: "東京都渋谷区渋谷2丁目24-12" }),
    building("2", { name: "テストスクエア" }),
  ],
  companies: [company("A", null, { name: "サンプル不動産株式会社", aliases: ["サンプル不動産"] })],
  candidates: [
    { candidate_id: "osm:way/1", name: "候補ビル", building_id: null, lng: 139.7, lat: 35.66 },
    { candidate_id: "osm:way/2", name: "サンプルタワー", building_id: "1", lng: 139.7, lat: 35.66 },
  ],
  companyBuildingCounts: new Map([["A", 4]]),
};

describe("検索", () => {
  it("表記ゆれ（全角半角・カタカナ/ひらがな・丁目表記）を吸収", () => {
    expect(normalizeText("ＡＢＣ　タワー")).toBe(normalizeText("abcたわー"));
    expect(normalizeText("渋谷2丁目24-12")).toBe(normalizeText("渋谷2-24-12"));
  });

  it("建物名・別名・所在地で建物を検索", () => {
    expect(search("サンプルタワー", data).buildings[0].matchedOn).toBe("name");
    expect(search("旧サンプル", data).buildings[0].matchedOn).toBe("alias");
    expect(search("渋谷2-24", data).buildings[0].matchedOn).toBe("address");
  });

  it("企業と関連建物数を区別して返す", () => {
    const r = search("さんぷる不動産", data);
    expect(r.companies[0].company.company_id).toBe("A");
    expect(r.companies[0].buildingCount).toBe(4);
  });

  it("建物レコードに対応済みの候補は重複表示しない", () => {
    const r = search("サンプルタワー", data);
    expect(r.candidates).toHaveLength(0);
    expect(search("候補", data).candidates).toHaveLength(1);
  });

  it("駅名で場所を検索", () => {
    expect(search("原宿", data).places[0].id).toBe("harajuku-sta");
  });

  it("空文字は結果なし", () => {
    const r = search("  ", data);
    expect(r.buildings.length + r.companies.length + r.places.length).toBe(0);
  });
});
