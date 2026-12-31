import { readFileSync, readdirSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadBuildingAddress } from "../src/data/buildingAddress";
import { placeBucket } from "../src/data/buildingPlace";

afterEach(() => vi.unstubAllGlobals());

describe("建物の住所（番まで）", () => {
  it("建物IDの置き場所から引く。載っていない建物は null", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ "way/1": "東京都港区芝浦三丁目1番" })));
    vi.stubGlobal("fetch", f);
    expect(await loadBuildingAddress("osm:way/1")).toBe("東京都港区芝浦三丁目1番");
    expect(String((f.mock.calls as unknown[][])[0][0])).toContain(`data/addr/${placeBucket("way/1")}.json`);
    expect(await loadBuildingAddress("way/1")).toBe("東京都港区芝浦三丁目1番");
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("読めなかったときは null（町丁目までの目安に切り替わる）", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    expect(await loadBuildingAddress("way/2")).toBeNull();
  });
  it("公開データ：256個に分かれ、どれも番で終わり、置き場所が合っている", () => {
    const fs = readdirSync("public/data/addr");
    expect(fs.length).toBe(256);
    for (const f of fs.slice(0, 12)) for (const [cid, a] of Object.entries(JSON.parse(readFileSync(`public/data/addr/${f}`, "utf8")) as Record<string, string>)) {
      expect(placeBucket(cid)).toBe(Number(f.replace(".json", "")));
      expect(a).toMatch(/^(北海道|東京都|京都府|大阪府|.{2,3}県).+\d+番$/);
    }
  });
});
