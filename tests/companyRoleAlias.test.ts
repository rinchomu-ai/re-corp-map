import { describe, expect, it } from "vitest";
import { roleAliasCompany } from "../src/domain/companyName";

// 施工・設計の役割のときだけ略称を正式名に寄せる（2026-12-17）
describe("roleAliasCompany", () => {
  it("施工の略称は正式名に", () => {
    expect(roleAliasCompany("鹿島", "general_contractor")).toBe("鹿島建設");
    expect(roleAliasCompany("株式会社竹中", "general_contractor")).toBe("竹中工務店");
    expect(roleAliasCompany("長谷川工務店", "general_contractor")).toBe("長谷工コーポレーション");
  });
  it("入居・所有など別の役割では寄せない", () => {
    expect(roleAliasCompany("株式会社鹿島", "tenant")).toBe("株式会社鹿島");
    expect(roleAliasCompany("竹中", "owner")).toBe("竹中");
    expect(roleAliasCompany("長谷川工務店", "developer")).toBe("長谷川工務店");
  });
  it("鹿島は開発でも寄せる", () => {
    expect(roleAliasCompany("鹿島", "developer")).toBe("鹿島建設");
  });
});
