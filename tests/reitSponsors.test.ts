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

import { findSponsor, leadShareholders, reitNames } from "../src/domain/reitSponsors";

describe("スポンサー（筆頭株主）と表記ゆれ", () => {
  it("筆頭株主を出す。同率なら全員", () => {
    expect(leadShareholders(base).map((h) => h.name)).toEqual(["A社"]);
    expect(leadShareholders({ ...base, shareholders: [{ name: "X", pct: 50 }, { name: "Y", pct: 50 }] }).map((h) => h.name)).toEqual(["X", "Y"]);
  });
  it("比率の記載がないとき：1社なら出す（100%とはみなさない）、複数なら決めない", () => {
    const one = { ...base, shareholders: [{ name: "親会社", pct: null }] };
    expect(isPublishableSponsor(one)).toBe(true);
    expect(leadShareholders(one)).toEqual([{ name: "親会社", pct: null }]);
    expect(totalPct(one)).toBeNull();
    expect(leadShareholders({ ...base, shareholders: [{ name: "P", pct: null }, { name: "Q", pct: null }] })).toEqual([]);
  });
  it("REIT名の表記ゆれ（空白・中黒）を吸収して引く", () => {
    const file = { reits: { Oneリート投資法人: base, 森トラストリート投資法人: base } };
    expect(findSponsor(file, "One リート投資法人")).toBe(base);
    expect(findSponsor(file, "森トラスト・リート投資法人")).toBe(base);
    expect(findSponsor(file, "無い投資法人")).toBeUndefined();
  });
  it("役割を問わず投資法人だけを取り出し、表記ゆれは1つにまとめる", () => {
    expect(reitNames(["三井不動産", "日本ビルファンド投資法人", "投資法人みらい", "投資法人 みらい"])).toEqual(["日本ビルファンド投資法人", "投資法人みらい"]);
  });
});
