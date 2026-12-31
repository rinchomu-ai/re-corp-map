import { describe, expect, it } from "vitest";
import { buildingRankColor, DEVELOPER_RANKS, RANK_OTHER_COLOR, rankOf } from "../src/domain/developerRanks";
import type { HintBuilding } from "../src/domain/hints";

const b = (...items: [string, string][]) => ({ items: items.map(([role, company]) => ({ role, company })) }) as unknown as HintBuilding;

describe("売上ランクの色", () => {
  it("6段・40社で、色はすべて違う", () => {
    expect(DEVELOPER_RANKS).toHaveLength(6);
    expect(DEVELOPER_RANKS.flatMap((r) => r.companies)).toHaveLength(40);
    expect(new Set([...DEVELOPER_RANKS.map((r) => r.color), RANK_OTHER_COLOR]).size).toBe(7);
  });
  it("40社の名前は、それぞれ自分の段だけに当たる", () => {
    for (const r of DEVELOPER_RANKS)
      for (const x of r.companies) expect(DEVELOPER_RANKS.filter((q) => q.companies.some((y) => y.match.test(x.name.replace(/\s/g, "")))).map((q) => q.key), x.name).toEqual([r.key]);
  });
  it("グループ会社・REIT は親会社の段、似た名前の別会社は入れない", () => {
    expect(rankOf("三井不動産レジデンシャル株式会社")?.key).toBe("SSS");
    expect(rankOf("株式会社サンケイビル")?.key).toBe("A");
    expect(rankOf("NOT A HOTEL株式会社")?.key).toBe("C");
    expect(rankOf("日本ビルファンド投資法人", () => "三井不動産系")?.key).toBe("SSS");
    expect(rankOf("東急建設")).toBeNull();
    expect(rankOf("東急百貨店")).toBeNull();
    expect(rankOf("三菱地所設計")?.key).toBe("SS"); // グループ会社は親会社の段
    expect(rankOf("長谷工コーポレーション")).toBeNull();
  });
  it("所有を先に見て、共同開発は上の段。施工だけなら塗らない", () => {
    expect(buildingRankColor(b(["developer", "三井不動産"], ["owner", "平和不動産"]))?.rank?.key).toBe("B");
    expect(buildingRankColor(b(["developer", "大京"], ["developer", "三菱地所レジデンス"]))?.rank?.key).toBe("SS");
    expect(buildingRankColor(b(["owner", "山田商店"]))).toEqual({ color: RANK_OTHER_COLOR, rank: null });
    expect(buildingRankColor(b(["general_contractor", "鹿島建設"]))).toBeNull();
  });
});
