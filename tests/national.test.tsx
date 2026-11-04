import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { parseHash, href } from "../src/router";
import { NationalCard, NationalDetailPage } from "../src/components/National";

afterEach(cleanup);

const b = { cid: "way/123", name: null, height: 31.5, levels: null, building: "yes", lng: 135.5, lat: 34.7 };

describe("全国の建物候補", () => {
  it("詳細ページのURLとソースIDが往復できる", () => {
    expect(parseHash(href.national("way/123"))).toEqual({ page: "national", cid: "way/123" });
    expect(parseHash("#/osm/relation/9")).toEqual({ page: "national", cid: "relation/9" });
    expect(parseHash("#/osm/node/1")).toEqual({ page: "map" });
    expect(parseHash("#/osm/way/abc")).toEqual({ page: "map" });
  });

  it("カードは企業関係未確認を表示し、不明値を推測しない", () => {
    render(<NationalCard b={b} onClose={() => {}} />);
    expect(screen.getByText("企業関係未確認")).toBeTruthy();
    expect(screen.getByText("名称未登録の建物")).toBeTruthy();
    expect(screen.getByText("31.5 m（OSMのタグ）")).toBeTruthy();
    expect(screen.getByText("公開情報では確認できず")).toBeTruthy(); // 階数
    expect(screen.getByText(/関係が「ない」という意味ではありません/)).toBeTruthy();
  });

  it("選択情報がなくても詳細ページはソースへのリンクを出す", () => {
    render(<NationalDetailPage cid="way/123" building={null} isDemo={false} />);
    expect(screen.getByRole("link", { name: "OSMで見る" }).getAttribute("href")).toBe("https://www.openstreetmap.org/way/123");
  });
});
