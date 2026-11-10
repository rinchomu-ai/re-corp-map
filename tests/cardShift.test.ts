import { describe, expect, it } from "vitest";
import { cardShift } from "../src/map/MapView";

describe("タップ時の地図のずらし方（スマホ）", () => {
  it("画面上側の見えている建物をタップしても動かさない", () => {
    expect(cardShift(375, 800, 200)).toBe(0);
    expect(cardShift(375, 800, 320)).toBe(0);
  });
  it("カードに隠れる下側をタップしたときだけ、見える位置まで上へずらす", () => {
    const dy = cardShift(375, 800, 600);
    expect(dy).toBeGreaterThan(0);
    expect(600 - dy).toBeLessThanOrEqual(800 * 0.4);
  });
  it("PC では動かさない", () => {
    expect(cardShift(1280, 800, 700)).toBe(0);
  });
});
