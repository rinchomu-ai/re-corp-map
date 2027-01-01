import { describe, expect, it } from "vitest";
import { buildingKeyHref, href, parseHash } from "../src/router";

describe("地図で選んだ建物のURL（#/sel/）", () => {
  it("#/sel/way/数字 は地図のまま、その建物を選ぶ", () => {
    expect(parseHash("#/sel/way/855400419")).toEqual({ page: "map", sel: "way/855400419" });
    expect(parseHash("#/sel/relation/123")).toEqual({ page: "map", sel: "relation/123" });
  });
  it("#/osm/ は今までどおり詳細ページ", () => {
    expect(parseHash("#/osm/way/855400419")).toEqual({ page: "national", cid: "way/855400419" });
  });
  it("国の3D都市モデルだけの建物（plateau/…）も、地図と詳細ページで開ける", () => {
    expect(parseHash("#/sel/plateau/13105-bldg-83")).toEqual({ page: "map", sel: "plateau/13105-bldg-83" });
    expect(parseHash("#/osm/plateau/13105-bldg-83")).toEqual({ page: "national", cid: "plateau/13105-bldg-83" });
    expect(href.back("plateau/13105-bldg-83")).toBe("#/sel/plateau/13105-bldg-83");
    expect(buildingKeyHref("osm:way/12")).toBe("#/sel/way/12");
    expect(buildingKeyHref("planned/x")).toBeNull();
    expect(parseHash("#/sel/plateau/x")).toEqual({ page: "map" });
  });
  it("数字でないIDは地図（選択なし）", () => {
    expect(parseHash("#/sel/way/abc")).toEqual({ page: "map" });
  });
});

describe("建物の場所を示すリンク", () => {
  it("位置を付けたリンクは、その位置も読み取る", () => {
    expect(href.sel("osm:way/12", 129.7171, 33.1801)).toBe("#/sel/way/12/129.717100,33.180100");
    expect(parseHash("#/sel/way/12/129.717100,33.180100")).toEqual({ page: "map", sel: "way/12", at: [129.7171, 33.1801] });
  });
  it("おかしな位置・日本の外の位置は使わない", () => {
    expect(parseHash("#/sel/way/12/abc")).toEqual({ page: "map", sel: "way/12" });
    expect(parseHash("#/sel/way/12/0,0")).toEqual({ page: "map", sel: "way/12" });
  });
  it("詳細ページの「← 地図」は、その建物を選んだ地図へ。OSM の建物でなければただの地図へ", () => {
    expect(href.back("way/12")).toBe("#/sel/way/12");
    expect(href.back("planned/planned-tokyo-torch-tower")).toBe("#/");
    expect(href.back(undefined)).toBe("#/");
  });
  it("詳細ページのリンクにも位置を付けられる（名前だけの建物用）", () => {
    expect(href.national("way/12", 129.7171, 33.1801)).toBe("#/osm/way/12/129.717100,33.180100");
    expect(href.national("way/12")).toBe("#/osm/way/12");
    expect(parseHash("#/osm/way/12/129.717100,33.180100")).toEqual({ page: "national", cid: "way/12", at: [129.7171, 33.1801] });
  });
});
