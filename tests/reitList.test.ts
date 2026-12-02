import { describe, expect, it } from "vitest";
import { reitRows } from "../src/pages/ReitList";

describe("REITの一覧（2026-12-02）", () => {
  it("調べた何系かを優先し、旧名はまとめ、地図の物件数の多い順に並べる", () => {
    const rows = reitRows(
      { reits: { 三井不動産商業ファンド投資法人: { group: "三井不動産系", status: "listed", aliases: ["フロンティア不動産投資法人"] }, GLP投資法人: { country: "米国", group: "アレス・マネジメント系" } } },
      { reits: { 日本ビルファンド投資法人: { asset_manager: "日本ビルファンドマネジメント株式会社", shareholders: [{ name: "三井不動産株式会社", pct: 46 }], source_url: "https://example.com", checked_at: "2026-11-10" } } } as never,
      (n) => (n === "日本ビルファンド投資法人" ? "三井不動産系" : ""),
      new Map([["フロンティア不動産投資法人", 5], ["GLP投資法人", 9], ["ある会社", 100]]),
    );
    expect(rows.map((r) => [r.name, r.group, r.buildings])).toEqual([
      ["GLP投資法人", "米国・アレス・マネジメント系", 9],
      ["三井不動産商業ファンド投資法人", "三井不動産系", 5],
      ["日本ビルファンド投資法人", "三井不動産系", 0],
    ]);
    expect(rows[1].status).toBe("上場");
  });
});
