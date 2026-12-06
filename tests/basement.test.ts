import { describe, expect, it } from "vitest";
import { overrideRows } from "../functions/api/admin-reports";
import { validateReport } from "../src/components/ReportIssue";
import { groupOverrides, type OverrideRow } from "../src/data/overrides";
import { floorNumber, floorsText } from "../src/components/info";

describe("地下の階数（2026-12-06）", () => {
  it("階数の表示：地上と地下", () => {
    expect(floorsText(28, 2)).toBe("28階・地下2階");
    expect(floorsText(28, null)).toBe("28階");
    expect(floorsText(null, 3)).toBe("地下3階");
    expect(floorsText(null, null)).toBeNull();
    expect(floorNumber("２階")).toBe(2);
    expect(floorNumber("")).toBeNull();
  });
  it("指摘で地下の階数を送れて、数字だけを反映する", () => {
    expect(validateReport([{ field: "basement", action: "change", before: null, after: "2" }], "")).toBeNull();
    expect(validateReport([{ field: "basement", action: "change", before: null, after: "地下2" }], "")).not.toBeNull();
    const rows = overrideRows("way/1", 3, [
      { field: "basement", action: "change", before: null, after: "2" },
      { field: "basement", action: "change", before: null, after: "x" },
    ] as never);
    expect(rows.map((r) => [r.field, r.after])).toEqual([["basement", "2"]]);
  });
  it("反映した地下の階数を建物の上書きに読む", () => {
    const r: OverrideRow = { id: 1, building_key: "way/1", field: "basement", role: null, action: "change", before: null, after: "3" };
    expect(groupOverrides([r]).get("way/1")?.basement).toBe("3");
  });
});
