import { describe, expect, it } from "vitest";
import { buildHintIndex, hintDetailRegion, hintCompanyId, hintCounts, hintMatches, pinLabel, type HintsFile } from "../src/domain/hints";

const item = (role: string, q: string, name: string, valid_to: string | null = null) => ({
  key: `${role}|${q}`, role, role_label: role, company: name, company_wikidata: q, valid_from: null, valid_to, reference_urls: [], flags: [],
});
const file: HintsFile = {
  generated_at: "x",
  buildings: {
    "way/1": { building_label: "A", wikidata_item: "Q1", lng: 1, lat: 1, items: [item("general_contractor", "Q10", "建設X"), item("operator", "Q20", "運営Y")] },
    "way/2": { building_label: "B", wikidata_item: "Q2", lng: 2, lat: 2, items: [item("owner", "Q10", "建設X")] },
    "way/3": { building_label: "C", wikidata_item: "Q3", lng: 3, lat: 3, items: [item("operator", "Q20", "運営Y", "2010-01-01")] },
  },
};
const idx = buildHintIndex(file);
const T = "2026-11-04";

describe("参考情報（未検証）のフィルター判定", () => {
  it("企業フィルターは全役割で該当", () => {
    expect([...hintMatches(idx, { kind: "company", companyId: hintCompanyId("Q10"), roles: null }, T)!].sort()).toEqual(["way/1", "way/2"]);
  });
  it("ゼネコン絞り込みは施工のみ（所有の建物は含めない）", () => {
    expect([...hintMatches(idx, { kind: "gc", companyId: hintCompanyId("Q10") }, T)!]).toEqual(["way/1"]);
  });
  it("終了した関係は現在の関係として扱わない", () => {
    expect([...hintMatches(idx, { kind: "company", companyId: hintCompanyId("Q20"), roles: null }, T)!]).toEqual(["way/1"]);
  });
  it("確認済み企業を選んだときは参考情報から該当を出さない", () => {
    expect(hintMatches(idx, { kind: "company", companyId: "c-001", roles: null }, T)!.size).toBe(0);
    expect(hintMatches(idx, { kind: "normal" }, T)).toBeNull();
  });
  it("会社ごとの件数とゼネコン件数", () => {
    const c = hintCounts(idx);
    expect(c.all.get(hintCompanyId("Q10"))).toBe(2);
    expect(c.gc.get(hintCompanyId("Q10"))).toBe(1);
    expect(c.gc.has(hintCompanyId("Q20"))).toBe(false);
  });
  it("ピンの会社名は運営を優先", () => {
    expect(pinLabel(file.buildings["way/1"])?.company).toBe("運営Y");
    expect(pinLabel(file.buildings["way/2"])?.company).toBe("建設X");
  });
});

import { expandHintsIndex, splitHints, type HintsFile as HF } from "../src/domain/hints";

describe("参考情報の地域分割", () => {
  const file: HF = {
    generated_at: "2026-11-05",
    company_revenue_million_jpy: { Q1: 100 },
    buildings: {
      "way/1": { building_label: "A", wikidata_item: "Q9", lng: 139.70, lat: 35.66, items: [
        { key: "operator|Q1", role: "operator", role_label: "運営者", company: "甲社", company_wikidata: "Q1", valid_from: null, valid_to: null, reference_urls: ["https://example.com"], flags: ["注意"], source: "osm" },
        { key: "general_contractor|Q2", role: "general_contractor", role_label: "施工", company: "乙建設", company_wikidata: "Q2", valid_from: null, valid_to: "2020-01-01", reference_urls: [], flags: [], source: "jawiki" },
      ] },
      "way/2": { building_label: "B", wikidata_item: "", lng: 135.5, lat: 34.7, items: [
        { key: "owner|Q1", role: "owner", role_label: "所有者", company: "甲社", company_wikidata: "Q1", valid_from: null, valid_to: null, reference_urls: [], flags: [], source: "wikidata" },
      ] },
      "way/3": { building_label: "C", wikidata_item: "", lng: null, lat: null, items: [] },
    },
  };
  it("索引から会社・役割・終了日・情報源を復元でき、詳細は地域ファイルに入る", () => {
    const { index, regions } = splitHints(file);
    expect(index.companies).toHaveLength(2);
    const back = expandHintsIndex(JSON.parse(JSON.stringify(index)));
    const a = back.buildings["way/1"];
    expect(a.items.map((i) => [i.role, i.company, i.company_wikidata, i.valid_to, i.source])).toEqual([
      ["operator", "甲社", "Q1", null, "osm"],
      ["general_contractor", "乙建設", "Q2", "2020-01-01", "jawiki"],
    ]);
    expect(a.items[0].reference_urls).toEqual([]); // 詳細は索引に含めない
    expect(a.wikidata_item).toBe(""); // Wikidata の番号も地域ファイルだけ
    expect(regions.get(hintDetailRegion(139.7, 35.66))!.buildings["way/1"].wikidata_item).toBe("Q9");
    expect(back.company_revenue_million_jpy).toEqual({ Q1: 100 });
    expect(regions.get(hintDetailRegion(139.7, 35.66))!.buildings["way/1"].items[0].reference_urls).toEqual(["https://example.com"]);
    expect(regions.get(hintDetailRegion(null, null, "way/3"))!.buildings["way/3"]).toBeTruthy();
    expect(regions.size).toBe(3);
  });
});

describe("hintDetailRegion（混み合う地域の詳細ファイルを16に分ける）", () => {
  it("東京・大阪の都心の格子だけ _0〜_15 に分け、ほかは hintRegion と同じ", async () => {
    const { hintDetailRegion, hintRegion } = await import("../src/domain/hints");
    expect(hintDetailRegion(139.7, 35.66)).toMatch(/^142_558_([0-9]|1[0-5])$/);
    expect(new Set([139.51, 139.65, 139.51, 139.65].map((lng, i) => hintDetailRegion(lng, [35.51, 35.51, 35.65, 35.65][i]))).size).toBe(4);
    expect(hintDetailRegion(136.9, 35.17)).toBe(hintRegion(136.9, 35.17));
    expect(hintDetailRegion(null, null, "way/3")).toBe(hintRegion(null, null, "way/3"));
  });
});
