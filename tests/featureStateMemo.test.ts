import { describe, expect, it, vi } from "vitest";
import { memoOf, replayFS, setFS } from "../src/map/featureStateMemo";
import { toState } from "../src/data/overrides";

function fakeMap() {
  const calls: unknown[] = [];
  return {
    calls,
    setFeatureState: vi.fn((t: unknown, s: unknown) => calls.push([t, s])),
    getSource: vi.fn(() => ({})),
    triggerRepaint: vi.fn(),
  };
}

describe("建物の状態を覚えて付け直す（2026-12-06）", () => {
  it("同じ建物に付けた状態はまとめて覚え、付け直しで全部もう一度付ける", () => {
    const m = fakeMap();
    const map = m as never;
    setFS(map, { source: "national", sourceLayer: "building", id: "way/1" }, { company: "#f00" });
    setFS(map, { source: "national", sourceLayer: "building", id: "way/1" }, { oh: 95 });
    setFS(map, { source: "local", id: 3 }, { ph: 40 });
    expect(memoOf(map)?.size).toBe(2);
    m.calls.length = 0;
    expect(replayFS(map)).toBe(2);
    expect(m.calls).toContainEqual([{ source: "national", sourceLayer: "building", id: "way/1" }, { company: "#f00", oh: 95 }]);
    expect(m.calls).toContainEqual([{ source: "local", id: 3 }, { ph: 40 }]);
    expect(m.triggerRepaint).toHaveBeenCalled();
  });
  it("直した内容の行から表示の形を作る（前回の内容を先に出すのに使う）", () => {
    const s = toState([{ id: 1, building_key: "osm:way/5", field: "height", role: null, action: "change", before: null, after: "95" }]);
    expect(s.map.get("way/5")?.height).toBe("95");
    expect(s.rows.get("way/5")?.length).toBe(1);
  });
});
