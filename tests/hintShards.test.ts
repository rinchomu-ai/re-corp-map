import { afterEach, describe, expect, it, vi } from "vitest";
import { isAreaPending, loadHintShards } from "../src/data/hintShards";

const TOKYO: [number, number] = [139.7671, 35.6812];
const NAGASAKI = { lng: 129.865, lat: 32.7503 };

/** 東京の周り40地域と、長崎1地域 */
function setup(onDict: () => void = () => {}) {
  const regions: Record<string, number> = { "131_519": 1 };
  for (let y = 0; y < 5; y++) for (let x = 0; x < 8; x++) regions[`${140 + y}_${555 + x}`] = 1;
  const order: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const k = /ix\/([^/]+)\.json/.exec(url)![1];
      if (k === "dict") {
        onDict();
        return { ok: true, json: async () => ({ regions, companies: [] }) };
      }
      order.push(k);
      return { ok: true, json: async () => ({ companies: {}, buildings: {} }) };
    }),
  );
  return order;
}
afterEach(() => vi.unstubAllGlobals());

describe("会社データを読む順番", () => {
  it("地域の一覧が届く前に地図が長崎へ動いたら、長崎から読む", async () => {
    const order = setup(() => void window.dispatchEvent(new CustomEvent("rcm:view", { detail: NAGASAKI })));
    expect(await loadHintShards("/", () => TOKYO, () => {})).toBe(true);
    expect(order[0]).toBe("131_519");
    expect(order).toHaveLength(41);
  });
  it("動かしていなければ、開いた場所から読む", async () => {
    const order = setup();
    await loadHintShards("/", () => TOKYO, () => {});
    expect(order[0]).not.toBe("131_519");
    expect(order.at(-1)).toBe("131_519");
    expect(new Set(order).size).toBe(order.length); // 同じ地域を2回読まない
  });
  it("反映するまでは読み込み中、最初の反映で見ている場所は読み込み済みになる", async () => {
    setup();
    const seen: boolean[][] = [];
    const p = loadHintShards("/", () => TOKYO, () => seen.push([isAreaPending(...TOKYO), isAreaPending(NAGASAKI.lng, NAGASAKI.lat)]));
    expect(isAreaPending(...TOKYO)).toBe(true);
    await p;
    expect(seen[0][0]).toBe(false);
    expect(seen.at(-1)).toEqual([false, false]);
    expect(isAreaPending(...TOKYO)).toBe(false);
  });
});
