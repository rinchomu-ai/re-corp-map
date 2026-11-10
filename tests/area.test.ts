import { describe, expect, it } from "vitest";
import { INITIAL_VIEW, isInJapan } from "../src/domain/area";

describe("起動時の表示位置", () => {
  it("初期表示は東京駅周辺", () => {
    const [lng, lat] = INITIAL_VIEW.center;
    expect(Math.abs(lng - 139.767)).toBeLessThan(0.01);
    expect(Math.abs(lat - 35.681)).toBeLessThan(0.01);
  });
  it("現在地が日本国内なら移動対象、海外なら対象外", () => {
    expect(isInJapan(139.7671, 35.6812)).toBe(true); // 東京駅
    expect(isInJapan(129.87, 32.75)).toBe(true); // 長崎
    expect(isInJapan(141.35, 43.06)).toBe(true); // 札幌
    expect(isInJapan(127.68, 26.21)).toBe(true); // 那覇
    expect(isInJapan(-122.42, 37.77)).toBe(false); // サンフランシスコ
    expect(isInJapan(Number.NaN, 35)).toBe(false);
  });
});
