import { describe, expect, it } from "vitest";
import { buildHintIndex, hintCompanyId, hintCounts, hintMatches, pinLabel, type HintsFile } from "../src/domain/hints";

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
