import { afterEach, describe, expect, it, vi } from "vitest";
import { loadMeasuredHeightsIn, measuredHeightOf } from "../src/domain/plateau";

describe("PLATEAU の実測の高さ", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("地図に映った地域のファイルだけを1回読み込み、cid で引ける", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ heights: { "way/1": 45.2 } }) }));
    vi.stubGlobal("fetch", fetchMock);
    // 品川から離れた範囲（丸の内）では読まない
    expect(loadMeasuredHeightsIn([139.76, 35.67, 139.77, 35.69])).toHaveLength(0);
    // 品川に重なる範囲で読む
    const ps = loadMeasuredHeightsIn([139.73, 35.61, 139.74, 35.62]);
    expect(ps).toHaveLength(1);
    await Promise.all(ps);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("data/plateau/shinagawa.json");
    expect(measuredHeightOf("way/1")).toBe(45.2);
    expect(measuredHeightOf("way/2")).toBeNull();
    // 2回目は読まない
    expect(loadMeasuredHeightsIn([139.73, 35.61, 139.74, 35.62])).toHaveLength(0);
  });
});
