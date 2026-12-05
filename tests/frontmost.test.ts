import { describe, expect, it } from "vitest";
import { drawnBox, entryAltitude, inShape } from "../src/map/frontmost";

const sq = (x: number, y: number, s = 1) => ({ type: "Polygon", coordinates: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]] });

describe("地図の立体の高さ（drawnBox）", () => {
  it("全国の建物：直した高さ > 実測 > 高さタグ > 直した階数 > 資料の高さ > 階数×3.3 > 資料の階数 > 9m", () => {
    expect(drawnBox("national", { height: 20, levels: 3 }, { oh: 124, ph: 126.7 }).top).toBe(124);
    expect(drawnBox("national", { height: 20 }, { ph: 33.9 }).top).toBe(33.9);
    expect(drawnBox("national", { height: 20, levels: 3 }, { ol: 30, th: 40 }).top).toBe(20);
    expect(drawnBox("national", { levels: 3 }, { ol: 30, th: 40 }).top).toBe(30);
    expect(drawnBox("national", { levels: 3 }, { th: 40 }).top).toBe(40);
    expect(drawnBox("national", { levels: 3 }, { tl: 50 }).top).toBeCloseTo(9.9);
    expect(drawnBox("national", {}, { tl: 50 }).top).toBe(50);
    expect(drawnBox("national", {}, {}).top).toBe(9);
  });
  it("実測の高さを使う建物は地面から", () => {
    expect(drawnBox("national", { min_height: 10, height: 30 }, {}).base).toBe(10);
    expect(drawnBox("national", { min_height: 10, height: 30 }, { ph: 30 }).base).toBe(0);
  });
  it("独自データの建物と PLATEAU だけの建物", () => {
    expect(drawnBox("local", { render_height: 12 }, { ph: 40 }).top).toBe(40);
    expect(drawnBox("local", { render_height: 12, render_min_height: 0 }, {}).top).toBe(12);
    expect(drawnBox("extra", { h: 17.2 }).top).toBe(17.2);
    // 直した階数（ol）は、高さタグの建物には使わず、階数からの目安・仮の高さの建物に使う
    expect(drawnBox("local", { render_height: 30, render_height_basis: "source_height" }, { ol: 66 }).top).toBe(30);
    expect(drawnBox("local", { render_height: 9.9, render_height_basis: "levels_estimate" }, { ol: 66 }).top).toBe(66);
  });
});

describe("手前の建物（entryAltitude）", () => {
  // 線：高さ0で (0.5, 0.5)、高くなるほど x がカメラ側（マイナス）へ 1m で 0.01 ずれる
  const ray = (a: number): [number, number] => [0.5 - a * 0.01, 0.5];
  it("押した点の真上にある低い建物より、手前の高い建物に先に入る", () => {
    const low = entryAltitude(ray, sq(0, 0), { base: 0, top: 17.2 }); // 足元の低い建物（屋根から入る）
    const tall = entryAltitude(ray, sq(-1.5, 0), { base: 0, top: 124 }); // 手前の高いビル（壁から入る）
    expect(low).toBe(17.2);
    expect(tall).not.toBeNull();
    expect(tall!).toBeGreaterThan(low!);
  });
  it("線が通らない建物は null", () => {
    expect(entryAltitude(ray, sq(5, 5), { base: 0, top: 50 })).toBeNull();
  });
  it("穴の中は形の外", () => {
    const withHole = { type: "Polygon", coordinates: [sq(0, 0, 3).coordinates[0], sq(1, 1, 1).coordinates[0]] };
    expect(inShape([1.5, 1.5], withHole)).toBe(false);
    expect(inShape([0.5, 0.5], withHole)).toBe(true);
  });
});
