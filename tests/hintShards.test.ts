import { afterEach, describe, expect, it, vi } from "vitest";
import { isAreaPending, loadHintShards, nearestFirst } from "../src/data/hintShards";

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

describe("近い順に1つずつ選ぶ", () => {
  it("動いたら新しい場所から選び直し、読んだ地域は出さない", () => {
    const taken = new Set<string>();
    let at = TOKYO;
    const n = nearestFirst(["131_519", "142_559", "142_560", "x"], () => at, (k) => taken.has(k));
    expect(n.peek()).toBe("142_559");
    taken.add("142_559");
    expect(n.peek()).toBe("142_560");
    at = [NAGASAKI.lng, NAGASAKI.lat];
    expect(n.peek()).toBe("131_519");
    expect(n.pendingWithin(0.3, (k) => taken.has(k))).toBe(true);
    taken.add("131_519");
    expect(n.pendingWithin(0.3, (k) => taken.has(k))).toBe(false);
    taken.add("142_560");
    expect(n.peek()).toBe("x"); // 位置不明は最後
    taken.add("x");
    expect(n.peek()).toBeUndefined();
  });
  it("場所が同じなら並べ直さない（1,350地域を全部選んでも一瞬）", () => {
    const keys = Array.from({ length: 1350 }, (_, i) => `${100 + (i % 45)}_${500 + Math.floor(i / 45)}`);
    const taken = new Set<string>();
    let checks = 0;
    const n = nearestFirst(keys, () => TOKYO, (k) => (checks++, taken.has(k)));
    for (let k = n.peek(); k; k = n.peek()) taken.add(k);
    expect(taken.size).toBe(1350);
    expect(checks).toBeLessThan(1350 * 3);
  });
});

describe("入居（テナント）だけの建物の色", () => {
  it("今いる場所の周りの入居は、遠い地域の会社データより先に読んで反映する。会社データは消えない", async () => {
    const regions: Record<string, number> = { "142_559": 1, "131_519": 1, "120_500": 1 };
    const order: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const k = /ix\/([^/]+)\.json/.exec(url)![1];
        if (k === "dict")
          return { ok: true, json: async () => ({ regions, tenantRegions: { "142_559": 1, "131_519": 1 }, companies: [], roles: [["owner", "所有者"], ["tenant", "入居"]], sources: [] }) };
        order.push(k);
        if (k === "142_559") return { ok: true, json: async () => ({ companies: { 0: ["a", "持ち主"] }, buildings: { "way/1": ["甲ビル", "", 139.76, 35.68, [[0, 0]]] } }) };
        if (k === "t_142_559") return { ok: true, json: async () => ({ companies: { 1: ["b", "店"] }, buildings: { "way/1": ["甲ビル", "", 139.76, 35.68, [[1, 1]]], "way/2": ["乙ビル", "", 139.76, 35.68, [[1, 1]]] } }) };
        return { ok: true, json: async () => ({ companies: {}, buildings: {} }) };
      }),
    );
    const seen: Record<string, number>[] = [];
    await loadHintShards("/", () => TOKYO, (ix) => seen.push(Object.fromEntries(Object.entries(ix.buildings).map(([c, b]) => [c, b[4].length]))));
    expect(order.slice().sort()).toEqual(["120_500", "131_519", "142_559", "t_131_519", "t_142_559"]); // 1回ずつ
    expect(order.indexOf("t_142_559")).toBeLessThan(order.indexOf("t_131_519"));
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.at(-1)).toEqual({ "way/1": 2, "way/2": 1 });
  });
});
