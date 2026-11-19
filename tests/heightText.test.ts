import { describe, expect, it } from "vitest";
import { heightText } from "../src/components/info";

describe("高さの表示", () => {
  it("高さタグがあればそのまま出す", () => {
    expect(heightText(31.5, 8)).toBe("31.5 m");
  });
  it("高さがなく階数があれば、階数からの目安と分かるように出す", () => {
    expect(heightText(null, 5)).toBe("約17 m（5階からの目安）");
  });
  it("どちらもなければ不明と出し、地図の仮の高さを添える", () => {
    expect(heightText(null, null)).toBe("不明（地図では仮に9 mで表示）");
  });
});
