import { describe, expect, it } from "vitest";
import { heightText } from "../src/components/info";

describe("高さの表示", () => {
  it("実測（PLATEAU）があれば最優先で出し、出典を添える", () => {
    expect(heightText(31.5, 8, 28.44)).toBe("28.4 m（実測・PLATEAU）");
    expect(heightText(null, null, 12)).toBe("12 m（実測・PLATEAU）");
    // PLATEAU にない市は、県の航空測量から計算した高さ。実測・PLATEAU とは書かない
    expect(heightText(null, null, 31.4, null, "兵庫県の航空測量")).toBe("約31 m（兵庫県の航空測量から計算）");
  });
  it("高さタグがあればそのまま出す", () => {
    expect(heightText(31.5, 8)).toBe("31.5 m");
  });
  it("高さがなく階数があれば、階数からの目安と分かるように出す", () => {
    expect(heightText(null, 5)).toBe("約17 m（5階からの目安）");
  });
  it("どちらもなければ不明と出し、地図の仮の高さを添える", () => {
    expect(heightText(null, null)).toBe("不明（地図では仮に9 mで表示）");
    // 似た建物からの目安は、ほかに何もないときだけ
    expect(heightText(null, null, null, { height: null, levels: null, guess: 4.9 })).toBe("約5 m（似た建物からの目安）");
    expect(heightText(null, 3, null, { height: null, levels: null, guess: 4.9 })).toBe("約10 m（3階からの目安）");
  });
});
