import { describe, expect, it } from "vitest";
import { constructionPublic, keepSite, plannedYearMonth, siteNotice, siteStatus, siteTitle, type ConstructionSite } from "../src/domain/construction";

describe("建設中・建設予定の場所", () => {
  it("年月を読む", () => {
    expect(plannedYearMonth("2027/4/1")).toBe("2027-04");
    expect(plannedYearMonth("2028年春 完成予定")).toBe("2028-12");
    expect(plannedYearMonth("未定")).toBeNull();
  });
  it("道路・鉄道の工事と、予定の時期を過ぎた場所は出さない", () => {
    expect(keepSite({ construction: "motorway" })).not.toBeNull();
    expect(keepSite({ name: "中央新幹線工事ヤード" })).not.toBeNull();
    expect(keepSite({ name: "Aビル", opening_date: "2025/10" })).not.toBeNull();
    expect(keepSite({ name: "ダイワロイネットホテル福井（仮称 2028年春完成予定）" })).toBeNull();
    expect(keepSite({ landuse: "construction" })).toBeNull();
  });
  it("状態", () => {
    expect(siteStatus({ name: "ユニオン建設予定地" })).toBe("建設予定地");
    expect(siteStatus({ name: "福岡天神センタービル解体工事" })).toBe("解体工事");
    expect(siteStatus({})).toBe("建設中");
  });
  it("案内は未確認と書き、中の建物から場所を引ける", () => {
    const s: ConstructionSite = { id: "way/1", name: "", status: "建設中", open: "2027-07-31", operator: "", seen: "", levels: null, polygon: [[[[139.1234567, 35], [139.2, 35], [139.2, 35.1]]]], inside: ["way/9"] };
    expect(siteTitle(s)).toBe("工事中・建設予定の場所");
    expect(siteNotice(s, true)).toContain("未確認");
    const fc = constructionPublic([s]);
    expect(fc.inside["way/9"]).toBe(0);
    expect(fc.features[0].geometry.coordinates[0][0][0][0]).toBe(139.12346);
  });
});
