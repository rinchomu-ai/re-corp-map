import { describe, expect, it } from "vitest";
import { canView, DEFAULT_LIMITS, memberLimitFor, monthKey, parseLimits } from "../src/plan/quota";

describe("無料で見られる件数", () => {
  it("上限までは新しい建物を見られ、上限に達したら見られない", () => {
    const seen = new Set(["a", "b"]);
    expect(canView(seen, "c", 3, false)).toBe(true);
    expect(canView(seen, "c", 2, false)).toBe(false);
  });
  it("上限に達しても、今月見たことのある建物はまた見られる", () => {
    expect(canView(new Set(["a", "b"]), "a", 2, false)).toBe(true);
  });
  it("有料プランは上限に関係なく見られる", () => {
    expect(canView(new Set(["a"]), "z", 0, true)).toBe(true);
  });
  it("上限の値：正しい数はそのまま、おかしい値は既定値に戻す", () => {
    expect(parseLimits({ guest: 5, member: 50, report_bonus: 10 })).toEqual({ guest: 5, member: 50, reportBonus: 10, filter: Infinity });
    expect(parseLimits({ guest: "x", member: -1 })).toEqual(DEFAULT_LIMITS);
    expect(parseLimits(null)).toEqual(DEFAULT_LIMITS);
    expect(DEFAULT_LIMITS).toEqual({ guest: 20, member: 100, reportBonus: 20, filter: Infinity });
  });
  it("絞り込みの件数：空なら制限なし、数を入れるとその件数", () => {
    expect(parseLimits({ filter: null }).filter).toBe(Infinity);
    expect(parseLimits({ filter: 10 }).filter).toBe(10);
  });
  it("会員は採用された指摘1件ごとに上限が増える", () => {
    expect(memberLimitFor(DEFAULT_LIMITS, 0)).toBe(100);
    expect(memberLimitFor(DEFAULT_LIMITS, 3)).toBe(160);
  });
  it("月の切り替えは日本時間の1日", () => {
    expect(monthKey(Date.UTC(2026, 10, 30, 14, 59))).toBe("2026-11"); // 日本時間 11/30 23:59
    expect(monthKey(Date.UTC(2026, 10, 30, 15, 0))).toBe("2026-12"); // 日本時間 12/1 0:00
  });
});
