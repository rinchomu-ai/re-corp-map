import { describe, expect, it } from "vitest";
import { groupOverrides, mergeOverridesIntoHints, type OverrideRow } from "../src/data/overrides";
import { buildHintIndex, type HintsFile } from "../src/domain/hints";

const file: HintsFile = {
  generated_at: "",
  buildings: {
    "way/1": { building_label: "Aビル", wikidata_item: "", lng: 139.7, lat: 35.6, items: [{ key: "owner|Q1", role: "owner", role_label: "所有者", company: "三井不動産", company_wikidata: "Q1", valid_from: null, valid_to: null, reference_urls: [], flags: [] }] },
  },
};
const row = (id: number, building_key: string, action: OverrideRow["action"], role: string, before: string | null, after: string | null): OverrideRow => ({ id, building_key, field: "company", role, action, before, after });

describe("指摘で入れた会社を会社の一覧に重ねる（2026-12-03）", () => {
  it("新しい会社は会社の一覧に増え、同じ名前の会社にはまとまり、削除した会社はその建物から消える", () => {
    const map = groupOverrides([
      row(1, "way/1", "add", "operator", null, "新しい運営会社"),
      row(2, "way/2", "add", "owner", null, "三井不動産"),
      row(3, "way/1", "remove", "owner", "三井不動産", null),
    ]);
    const ix = buildHintIndex(mergeOverridesIntoHints(file, map));
    const names = [...ix.companies.values()].map((c) => c.name).sort();
    expect(names).toEqual(["三井不動産", "新しい運営会社"]);
    const mitsui = [...ix.companies.values()].find((c) => c.name === "三井不動産")!;
    expect([...mitsui.cids]).toEqual(["way/2"]);
    expect(ix.byCid.get("way/1")!.items.map((i) => i.company)).toEqual(["新しい運営会社"]);
  });
  it("修正がなければ元のまま", () => {
    expect(mergeOverridesIntoHints(file, new Map())).toBe(file);
  });
});
