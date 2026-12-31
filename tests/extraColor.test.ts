import { describe, expect, it, vi } from "vitest";
vi.mock("maplibre-gl", () => ({ default: {}, Map: class {}, Marker: class {}, addProtocol: () => {}, setWorkerUrl: () => {}, setWorkerCount: () => {}, prewarm: () => {} }));
import { extraColor, stateTarget } from "../src/map/MapView";

describe("PLATEAU だけの建物の色", () => {
  it("番号ごとに、色を付ける層を選ぶ", () => {
    expect(stateTarget("plateau/13105-bldg-15600")).toEqual({ source: "plateau-extra", id: "13105-bldg-15600" });
    expect(stateTarget("way/1")).toMatchObject({ sourceLayer: "building", id: "way/1" });
  });
  it("会社の色を、高さだけの色より先に見る", () => {
    const e = JSON.stringify(extraColor("#111", "#222"));
    expect(e.indexOf('"company"')).toBeGreaterThan(0);
    expect(e.indexOf('"company"')).toBeLessThan(e.indexOf('"h"'));
    expect(e).toContain('"ovinfo"');
  });
});
