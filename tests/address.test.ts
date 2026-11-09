import { describe, expect, it } from "vitest";
import { formatAddress, ringCenter } from "../src/domain/address";

const muni = { "22203": "静岡県沼津市", "1101": "北海道札幌市中央区", "13101": "東京都千代田区" };

describe("formatAddress", () => {
  it("市区町村と町丁目をつなぐ", () => {
    expect(formatAddress(muni, { muniCd: "22203", lv01Nm: "大手町一丁目" })).toBe("静岡県沼津市大手町一丁目");
  });
  it("先頭が0の市区町村コードも引ける", () => {
    expect(formatAddress(muni, { muniCd: "01101", lv01Nm: "北一条西二丁目" })).toBe("北海道札幌市中央区北一条西二丁目");
  });
  it("町丁目がない（－）ときは市区町村まで", () => {
    expect(formatAddress(muni, { muniCd: "13101", lv01Nm: "－" })).toBe("東京都千代田区");
  });
  it("分からないときは null", () => {
    expect(formatAddress(muni, { muniCd: "99999", lv01Nm: "x" })).toBeNull();
    expect(formatAddress(muni, null)).toBeNull();
    expect(formatAddress(muni, {})).toBeNull();
  });
});

describe("ringCenter", () => {
  it("閉じた外周の頂点の平均（終点の重複は除く）", () => {
    const g = { type: "Polygon", coordinates: [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]] };
    expect(ringCenter(g)).toEqual([1, 1]);
  });
  it("マルチポリゴンは最初の外周", () => {
    const g = { type: "MultiPolygon", coordinates: [[[[10, 10], [12, 10], [12, 12], [10, 12], [10, 10]]]] };
    expect(ringCenter(g)).toEqual([11, 11]);
  });
});
