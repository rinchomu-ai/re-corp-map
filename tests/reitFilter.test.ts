import { describe, expect, it } from "vitest";
import { buildHintIndex, hintMatches, type HintsFile } from "../src/domain/hints";
import { isReitName } from "../src/domain/logic";

const item = (role: string, company: string, qid: string) => ({
  key: `${role}|${qid}`,
  role,
  role_label: role,
  company,
  company_wikidata: qid,
  valid_from: null,
  valid_to: null,
  reference_urls: ["https://example.com"],
  flags: [],
});
const file = {
  generated_at: "x",
  buildings: {
    "way/1": { building_label: "REITのビル", wikidata_item: "", lng: 139.7, lat: 35.6, items: [item("owner", "テスト投資法人", "Q1")] },
    "way/2": { building_label: "普通のビル", wikidata_item: "", lng: 139.7, lat: 35.6, items: [item("owner", "テスト不動産", "Q2")] },
    "way/3": { building_label: "REITが施工？", wikidata_item: "", lng: 139.7, lat: 35.6, items: [item("operator", "別の投資法人", "Q3")] },
  },
} as unknown as HintsFile;

describe("REIT タブ", () => {
  it("名前に「投資法人」を含む会社を REIT とみなす", () => {
    expect(isReitName("日本ビルファンド投資法人")).toBe(true);
    expect(isReitName("三井不動産")).toBe(false);
    expect(isReitName(null)).toBe(false);
  });
  it("REIT が所有者の建物だけを該当にする（運営など所有以外の役割は含めない）", () => {
    const m = hintMatches(buildHintIndex(file), { kind: "reit" }, "2026-11-10");
    expect([...(m ?? [])]).toEqual(["way/1"]);
  });
});
