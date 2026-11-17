import { describe, expect, it } from "vitest";
import {
  arrowRotation,
  GPS_HEADING_TTL_MS,
  headingFromCoords,
  headingFromOrientation,
  normalizeDeg,
  offsetLngLat,
  pickHeading,
  screenAngle,
} from "../src/map/heading";

describe("現在地の向き", () => {
  it("角度は 0〜360 未満にそろえる", () => {
    expect(normalizeDeg(-90)).toBe(270);
    expect(normalizeDeg(450)).toBe(90);
    expect(normalizeDeg(0)).toBe(0);
  });

  it("移動中の heading を使い、止まっている・値がないときは使わない", () => {
    expect(headingFromCoords({ heading: 45, speed: 3 })).toBe(45);
    expect(headingFromCoords({ heading: 45, speed: null })).toBe(45);
    expect(headingFromCoords({ heading: null, speed: 3 })).toBeNull();
    expect(headingFromCoords({ heading: NaN, speed: 3 })).toBeNull();
    expect(headingFromCoords({ heading: 0, speed: 0 })).toBeNull();
  });

  it("スマホの向き：iOS は webkitCompassHeading、ほかは絶対方位の alpha（反時計回り）", () => {
    expect(headingFromOrientation({ alpha: 10, webkitCompassHeading: 120 })).toBe(120);
    expect(headingFromOrientation({ alpha: 90, absolute: true })).toBe(270);
    expect(headingFromOrientation({ alpha: 0, absolute: true })).toBe(0);
    // 北が分からない（絶対方位でない）ときは使わない
    expect(headingFromOrientation({ alpha: 90, absolute: false })).toBeNull();
    expect(headingFromOrientation({ alpha: null, absolute: true })).toBeNull();
    // 横持ち（画面が 90 度回っている）
    expect(headingFromOrientation({ alpha: 0, webkitCompassHeading: 350 }, 90)).toBe(80);
  });

  it("新しい GPS の向き → スマホの向き → なし の順に選ぶ", () => {
    const now = 100000;
    expect(pickHeading({ deg: 30, at: now - 1000 }, 200, now)).toBe(30);
    expect(pickHeading({ deg: 30, at: now - GPS_HEADING_TTL_MS - 1 }, 200, now)).toBe(200);
    expect(pickHeading(null, 200, now)).toBe(200);
    expect(pickHeading(null, null, now)).toBeNull();
  });

  it("地図を回したぶん矢印を戻す", () => {
    expect(arrowRotation(90, 0)).toBe(90);
    expect(arrowRotation(90, 90)).toBe(0);
    expect(arrowRotation(0, 45)).toBe(315);
  });

  it("画面上の向き：上=0、右=90、下=180、左=270", () => {
    const o = { x: 100, y: 100 };
    expect(screenAngle(o, { x: 100, y: 50 })).toBeCloseTo(0);
    expect(screenAngle(o, { x: 150, y: 100 })).toBeCloseTo(90);
    expect(screenAngle(o, { x: 100, y: 150 })).toBeCloseTo(180);
    expect(screenAngle(o, { x: 50, y: 100 })).toBeCloseTo(270);
    expect(screenAngle(o, o)).toBeNull();
  });

  it("方位に向かって少し進んだ点：北なら緯度が増え、東なら経度が増える", () => {
    const [lng1, lat1] = offsetLngLat(139.7, 35.6, 0, 100);
    expect(lng1).toBeCloseTo(139.7, 9);
    expect(lat1).toBeGreaterThan(35.6);
    const [lng2, lat2] = offsetLngLat(139.7, 35.6, 90, 100);
    expect(lng2).toBeGreaterThan(139.7);
    expect(lat2).toBeCloseTo(35.6, 9);
  });
});
