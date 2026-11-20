import { describe, expect, it } from "vitest";
import { availableGroups, ROLE_GROUPS, toggleGroup } from "../src/domain/roleGroups";

describe("役割ボタンのまとめ方", () => {
  it("データがあるグループだけ", () => {
    expect(availableGroups(new Set(["general_contractor"])).map((g) => g.id)).toEqual(["build"]);
    expect(availableGroups(new Set(["owner", "operator", "investor"])).map((g) => g.id)).toEqual(["operate", "own", "invest"]);
    expect(availableGroups(new Set(["other"]))).toEqual([]);
    expect(availableGroups(new Set(["designer"])).map((g) => g.id)).toEqual(["design"]);
  });
  it("切り替え：全部ONに戻ると絞り込みなし（null）", () => {
    const shown = ROLE_GROUPS.filter((g) => g.id !== "invest");
    const r1 = toggleGroup(shown[0], null, shown); // 施工をOFF
    expect(r1).toEqual(["designer", "operator", "property_manager", "owner", "developer"]);
    expect(toggleGroup(shown[0], r1, shown)).toBeNull(); // 施工をONに戻す
  });
});

import { isGeneralContractorCompany } from "../src/domain/roleGroups";
describe("不動産会社とゼネコンの振り分け", () => {
  it("施工が多ければゼネコン、それ以外が多ければ不動産会社", () => {
    expect(isGeneralContractorCompany(84, 1)).toBe(true);
    expect(isGeneralContractorCompany(0, 19)).toBe(false);
    expect(isGeneralContractorCompany(2, 5)).toBe(false);
  });
});
