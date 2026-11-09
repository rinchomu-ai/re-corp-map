import { describe, expect, it } from "vitest";
import { isPublishableSponsor, sortedShareholders, totalPct, type ReitSponsor } from "../src/domain/reitSponsors";

const base: ReitSponsor = {
  asset_manager: "テスト運用",
  shareholders: [
    { name: "B社", pct: 35 },
    { name: "A社", pct: 46 },
    { name: "C社", pct: 5 },
  ],
  source_url: "https://example.com/company",
  checked_at: "2026-11-10",
};

describe("isPublishableSponsor", () => {
  it("出典URL・株主・範囲内の比率がそろえば表示する", () => {
    expect(isPublishableSponsor(base)).toBe(true);
  });
  it("出典URLがなければ表示しない", () => {
    expect(isPublishableSponsor({ ...base, source_url: "" })).toBe(false);
  });
  it("範囲外の比率を含めば表示しない", () => {
    expect(isPublishableSponsor({ ...base, shareholders: [{ name: "A社", pct: 120 }] })).toBe(false);
    expect(isPublishableSponsor({ ...base, shareholders: [{ name: "A社", pct: 0 }] })).toBe(false);
  });
  it("株主がいなければ表示しない", () => {
    expect(isPublishableSponsor({ ...base, shareholders: [] })).toBe(false);
    expect(isPublishableSponsor(undefined)).toBe(false);
  });
});

describe("並び順と合計", () => {
  it("比率の大きい順", () => {
    expect(sortedShareholders(base).map((h) => h.name)).toEqual(["A社", "B社", "C社"]);
  });
  it("合計は出典のまま（100%に補正しない）", () => {
    expect(totalPct(base)).toBe(86);
    expect(base.shareholders.map((h) => h.pct)).toEqual([35, 46, 5]);
  });
});
