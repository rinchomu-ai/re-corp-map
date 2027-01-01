import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BuildingKeyLink } from "../src/components/BuildingKeyLink";
import { NationalCard, NationalDetailPage } from "../src/components/National";
import { loadPoiRegion } from "../src/components/PoiName";
import { fetchBuildingPlace, loadBuildingPlace, placeBucket } from "../src/data/buildingPlace";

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
  it("「データに無い」は null、「読めなかった」は例外で分かれる。読み直しはブラウザの覚えている失敗を使わない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    await expect(fetchBuildingPlace("way/608")).rejects.toThrow();
    serve({});
    expect(await fetchBuildingPlace("way/608")).toBeNull();
    expect(vi.mocked(fetch).mock.calls[0][1]).toEqual({ cache: "reload" });
  });
  it("詳細ページ：データに無い建物も、リンクに位置が付いていれば、中の施設からの名前と位置が出る", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string) =>
        /data\/places\//.test(u) ? new Response("{}") : /data\/names\/r\//.test(u) ? new Response(JSON.stringify({ "way/709": [["テスト会館", "公民館", 1]] })) : new Response("", { status: 404 }),
      ),
    );
    render(<NationalDetailPage cid="way/709" building={null} at={[141.3, 43.1]} isDemo={false} />);
    expect(await screen.findByText(/43\.10000, 141\.30000/)).toBeTruthy();
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toContain("テスト会館");
  });
  it("詳細ページ：位置の付いていないリンクは、読み込み中・読めなかった・データがない、を分けて出す", async () => {
    serve({});
    render(<NationalDetailPage cid="way/810" building={null} isDemo={false} />);
    expect(screen.getByText("建物の名前と場所を読み込み中…")).toBeTruthy();
    expect(await screen.findByText(/名前と場所のデータがまだありません/)).toBeTruthy();
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    render(<NationalDetailPage cid="way/911" building={null} isDemo={false} />);
    const again = await screen.findByRole("button", { name: "もう一度読み込む" }, { timeout: 8000 });
    serve({ "way/911": ["戻ったビル", 139.7, 35.6] });
    fireEvent.click(again);
    expect(await screen.findByRole("heading", { name: "戻ったビル" })).toBeTruthy();
  }, 15000);
  it("名前だけの建物のデータも、読めなかった結果は覚え続けない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Load failed"))));
    expect(await loadPoiRegion("1_1")).toEqual({});
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ "way/1": [] }))));
    expect(await loadPoiRegion("1_1")).toEqual({ "way/1": [] });
  });
});
