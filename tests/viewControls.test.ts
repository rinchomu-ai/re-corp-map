import { describe, expect, it } from "vitest";
import { geolocationErrorMessage, nextPitch, PITCH_3D } from "../src/map/viewControls";

describe("3D/2D 切り替え", () => {
  it("斜め（3D）なら真上（2D）へ、真上なら斜めへ。何度押しても交互に切り替わる", () => {
    expect(nextPitch(55)).toBe(0);
    expect(nextPitch(0)).toBe(PITCH_3D);
    expect(nextPitch(nextPitch(0))).toBe(0);
    expect(nextPitch(5)).toBe(PITCH_3D);
  });
});

describe("現在地が取れないときの案内", () => {
  it("理由ごとに日本語で知らせる", () => {
    expect(geolocationErrorMessage(1)).toMatch(/許可されていません/);
    expect(geolocationErrorMessage(3)).toMatch(/時間がかかって/);
    expect(geolocationErrorMessage(2)).toMatch(/取得できませんでした/);
  });
});
