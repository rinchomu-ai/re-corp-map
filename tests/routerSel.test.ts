import { describe, expect, it } from "vitest";
import { parseHash } from "../src/router";

describe("地図で選んだ建物のURL（#/sel/）", () => {
  it("#/sel/way/数字 は地図のまま、その建物を選ぶ", () => {
    expect(parseHash("#/sel/way/855400419")).toEqual({ page: "map", sel: "way/855400419" });
    expect(parseHash("#/sel/relation/123")).toEqual({ page: "map", sel: "relation/123" });
  });
  it("#/osm/ は今までどおり詳細ページ", () => {
    expect(parseHash("#/osm/way/855400419")).toEqual({ page: "national", cid: "way/855400419" });
  });
  it("数字でないIDは地図（選択なし）", () => {
    expect(parseHash("#/sel/way/abc")).toEqual({ page: "map" });
  });
});
