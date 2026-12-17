import { describe, expect, it } from "vitest";
import { shardHintsIndex, type HintsIndexFile } from "../src/domain/hints";

// 入居（tenant）は別の地域ファイル t_<地域> に分ける（2026-12-17）
describe("shardHintsIndex の入居の分け方", () => {
  const ix: HintsIndexFile = {
    generated_at: "",
    company_revenue_million_jpy: {},
    company_real_estate: [],
    companies: [
      ["research:三菱地所", "三菱地所"],
      ["research:小さな会社", "小さな会社"],
    ],
    roles: [
      ["owner", "所有者"],
      ["tenant", "入居（本店）"],
    ],
    sources: ["research"],
    buildings: {
      "way/1": ["ビルA", "", 139.76, 35.68, [[0, 0, 0, 0], [1, 1, 0, 0, 1]]],
      "way/2": ["ビルB", "", 139.761, 35.681, [[1, 1, 0, 0, 1]]],
      "way/3": ["ビルC", "", 139.762, 35.682, [[0, 0, 0, 0]]],
    },
  } as never;
  const { dict, shards } = shardHintsIndex(ix);
  const key = Object.keys(dict.regions)[0];

  it("入居以外の地域ファイルには入居の項目を入れない", () => {
    const main = shards.get(key)!.buildings;
    expect(main["way/1"][4]).toEqual([[0, 0, 0, 0]]);
    expect(main["way/2"]).toBeUndefined(); // 入居だけの建物は入れない
    expect(main["way/3"][4]).toEqual([[0, 0, 0, 0]]);
  });
  it("入居の地域ファイルには入居の項目だけ", () => {
    expect(dict.tenantRegions).toEqual({ [key]: 2 });
    const t = shards.get(`t_${key}`)!;
    expect(t.buildings["way/1"][4]).toEqual([[1, 1, 0, 0, 1]]);
    expect(t.buildings["way/2"][4]).toEqual([[1, 1, 0, 0, 1]]);
    expect(t.companies).toEqual({ 1: ["research:小さな会社", "小さな会社"] });
  });
});
