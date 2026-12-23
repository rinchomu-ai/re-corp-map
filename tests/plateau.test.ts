import { afterEach, describe, expect, it, vi } from "vitest";
import { loadMeasuredHeightAt, loadMeasuredHeightsIn, measuredHeightOf } from "../src/domain/plateau";

describe("PLATEAU の実測の高さ", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("マスの一覧を読み、地図に映ったマスのファイルだけを1回読み込み、cid で引ける", async () => {
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        String(url).endsWith("index.json")
          ? { areas: [{ key: "t23-4-2", bbox: [139.72, 35.58, 139.76, 35.62] }, { key: "t23-5-4", bbox: [139.76, 35.66, 139.8, 35.7] }] }
          : { heights: { "way/1": 45.2 } },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const [p] = loadMeasuredHeightsIn([139.73, 35.61, 139.74, 35.615]);
    const got = await p;
    expect(got.get("way/1")).toBe(45.2);
    const urls = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls.some((u) => u.endsWith("data/plateau/index.json"))).toBe(true);
    expect(urls.some((u) => u.endsWith("data/plateau/t23-4-2.json"))).toBe(true);
    expect(urls.some((u) => u.endsWith("data/plateau/t23-5-4.json"))).toBe(false);
    expect(measuredHeightOf("way/1")).toBe(45.2);
    expect(measuredHeightOf("way/2")).toBeNull();
    // 2回目は読まない
    const n = fetchMock.mock.calls.length;
    await loadMeasuredHeightsIn([139.73, 35.61, 139.74, 35.615])[0];
    expect(fetchMock.mock.calls.length).toBe(n);
  });

  it("詳細ページが1点だけ先に読んでも、あとで地図がその場所を映したときに高さが地図へ渡る（読み直しはしない）", async () => {
    const fetchMock = vi.fn(async (_url: string) => ({ ok: true, json: async () => ({ heights: { "way/77": 164.6 } }) }));
    vi.stubGlobal("fetch", fetchMock);
    // 上のテストで読んだ一覧のうち、まだ読んでいないマス（t23-5-4）
    await loadMeasuredHeightAt(139.783, 35.67);
    expect(measuredHeightOf("way/77")).toBe(164.6);
    const n = fetchMock.mock.calls.length;
    expect((await loadMeasuredHeightsIn([139.78, 35.665, 139.79, 35.675])[0]).get("way/77")).toBe(164.6);
    expect(fetchMock.mock.calls.length).toBe(n);
  });
});
