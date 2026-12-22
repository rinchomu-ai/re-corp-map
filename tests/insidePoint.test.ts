import { describe, expect, it } from "vitest";
import { insidePoint, type XY } from "../src/domain/insidePoint";
import { covers, growBox, inBox, limitView } from "../src/map/nearBox";

const poly = (...rings: XY[][]) => ({ type: "Polygon", coordinates: rings });
describe("建物の中の代表点（Googleマップのリンク）", () => {
  it("四角い建物は真ん中", () => {
    const c = insidePoint([poly([[139.7, 35.6], [139.702, 35.6], [139.702, 35.601], [139.7, 35.601], [139.7, 35.6]])])!;
    expect(c[0]).toBeCloseTo(139.701, 7);
    expect(c[1]).toBeCloseTo(35.6005, 7);
  });
  it("頂点が片側に多くても寄らない", () => {
    const c = insidePoint([poly([[0, 0], [10, 0], [10, 2], [10, 4], [10, 6], [10, 8], [10, 10], [0, 10], [0, 0]])])!;
    expect(c[0]).toBeCloseTo(5, 9);
  });
  it("コの字の建物は、重心ではなく建物の中の点", () => {
    const c = insidePoint([poly([[0, 0], [10, 0], [10, 1], [1, 1], [1, 9], [10, 9], [10, 10], [0, 10], [0, 0]])])!;
    expect(c[0] > 0 && c[0] < 10 && (c[1] < 1 || c[1] > 9 || c[0] < 1)).toBe(true);
  });
  it("真ん中に穴がある建物は、穴の中にしない", () => {
    const c = insidePoint([poly([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[2, 2], [8, 2], [8, 8], [2, 8], [2, 2]])])!;
    expect(c[0] > 2 && c[0] < 8 && c[1] > 2 && c[1] < 8).toBe(false);
  });
  it("タイルの境目で切れた切れ端は、いちばん大きいものの中", () => {
    const c = insidePoint([poly([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]), { type: "MultiPolygon", coordinates: [[[[1, 0], [9, 0], [9, 1], [1, 1], [1, 0]]]] }])!;
    expect(c[0]).toBeCloseTo(5, 9);
  });
  it("形がなければ null", () => expect(insidePoint([{ type: "Point", coordinates: [0, 0] }])).toBeNull());
});
describe("会社の色を付ける範囲", () => {
  const b = growBox([139.7, 35.6, 139.8, 35.7]);
  it("少し動かしただけなら付け直さない", () => {
    expect(covers(b, [139.75, 35.65, 139.85, 35.75])).toBe(true);
    expect(covers(b, [139.9, 35.6, 140, 35.7])).toBe(false);
  });
  it("日本全体まで引いても、付ける範囲は中心の周りまで", () => {
    const v = limitView([122, 24, 146, 46], { lng: 139.7, lat: 35.6 });
    expect(v[2] - v[0]).toBeCloseTo(0.8, 6);
  });
  it("位置の分からない建物は付ける", () => {
    expect(inBox(b, { lng: null, lat: null })).toBe(true);
    expect(inBox(b, { lng: 135.5, lat: 34.7 })).toBe(false);
  });
});
