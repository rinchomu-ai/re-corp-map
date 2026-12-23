import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BuildingKeyLink } from "../src/components/BuildingKeyLink";
import { NationalCard, NationalDetailPage } from "../src/components/National";
import { loadBuildingPlace, placeBucket } from "../src/data/buildingPlace";

const serve = (rows: Record<string, unknown>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string) => (/data\/places\//.test(String(u)) ? new Response(JSON.stringify(rows)) : new Response("", { status: 404 }))),
  );
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("建物IDから名前と位置を引く", () => {
  it("決まった番号のファイルから引き、osm: 付きでも同じ。無い建物は null", async () => {
    serve({ "way/101": ["テストビル", 139.7, 35.6] });
    expect(await loadBuildingPlace("osm:way/101")).toEqual({ name: "テストビル", lng: 139.7, lat: 35.6, height: null, levels: null, building: null });
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain(`data/places/${placeBucket("way/101")}.json`);
    serve({});
    expect(await loadBuildingPlace("way/102")).toBeNull();
  });
  it("読めなかったときは null で、次はもう一度読む", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>")));
    expect(await loadBuildingPlace("way/203")).toBeNull();
    serve({ "way/203": [null, 130, 33] });
    expect(await loadBuildingPlace("way/203")).toEqual({ name: null, lng: 130, lat: 33, height: null, levels: null, building: null });
  });
  it("管理ページの一覧は、番号ではなく建物名でリンクする", async () => {
    serve({ "way/304": ["一覧ビル", 139.7, 35.6] });
    render(<BuildingKeyLink buildingKey="osm:way/304" link="#/sel/way/304" />);
    expect((await screen.findByRole("link", { name: "一覧ビル" })).getAttribute("href")).toBe("#/sel/way/304");
  });
  it("詳細ページを直接開いても名前が出て、「← 地図」はその建物の場所へ戻る", async () => {
    serve({ "way/405": ["直接ビル", 139.7, 35.6] });
    render(<NationalDetailPage cid="way/405" building={null} isDemo={false} />);
    expect(await screen.findByRole("heading", { name: "直接ビル" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /この建物の場所に戻る/ }).getAttribute("href")).toMatch(/^#\/sel\/way\/405/);
  });
  it("リンクで開いた建物も、地図の形に付いている高さ・階数が出る（詳細ページとカード）", async () => {
    serve({ "way/506": ["階数ビル", 139.7, 35.6, null, 10, "office"], "way/507": ["高さビル", 139.7, 35.6, 52.5] });
    render(<NationalDetailPage cid="way/506" building={null} isDemo={false} />);
    expect(await screen.findByText("約33 m（10階からの目安）")).toBeTruthy();
    cleanup();
    render(<NationalCard b={{ cid: "way/507", name: "高さビル", height: null, levels: null, building: null, lng: 139.7, lat: 35.6 }} onClose={() => {}} />);
    expect(await screen.findByText(/52\.5 m/)).toBeTruthy();
  });
});
