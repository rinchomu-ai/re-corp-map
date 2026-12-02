import { describe, expect, it } from "vitest";
import { overrideRenderHeight } from "../src/data/overrides";

describe("指摘で直した高さ・階数を地図の立体に使う（2026-12-02）", () => {
  it("直した高さはそのまま、直した階数は×3.3m。数字でなければ使わない", () => {
    expect(overrideRenderHeight({ height: "120" })).toEqual({ height: 120, levelsHeight: null });
    expect(overrideRenderHeight({ height: "１２０ｍ" })).toEqual({ height: 120, levelsHeight: null });
    expect(overrideRenderHeight({ levels: "10" })).toEqual({ height: null, levelsHeight: 33 });
    expect(overrideRenderHeight({ height: "高い", levels: "" })).toEqual({ height: null, levelsHeight: null });
  });
});
