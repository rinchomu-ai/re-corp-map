/** 建物リンク（#/sel/…）：「読み込み中」「読み込みに失敗」「本当に位置がない」を分ける（2027-01-02） */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NationalBuilding } from "../src/map/MapView";

interface MapProps {
  fly: { lng: number; lat: number } | null;
  selectedNationalCid: string | null;
  onSelect: (fid: number | null, nearby: number[]) => void;
  onNationalSelect: (b: NationalBuilding) => void;
  onNotice: (msg: string, at?: { lng: number; lat: number }, size?: { height: number | null; levels: number | null; cid?: string }) => void;
}
let map: MapProps;
vi.mock("../src/map/MapView", () => ({
  MapView: (p: MapProps) => {
    map = p;
    return <div data-testid="map" />;
  },
}));

const NONE = /場所のデータがまだないため/;
const FAILED = /場所のデータを読み込めませんでした/;
const bundle = { mode: "real", generated_at: "", buildings: [], companies: [], relationships: [], evidence: [], facilities: [], images: [], attributions: [] };
const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } });
let places: () => Promise<Response>;
const other: NationalBuilding = { cid: "way/999", name: "別のビル", height: null, levels: null, building: "office", lng: 130.1, lat: 33.1 };
/** 地図で建物を押したときと同じ順で呼ぶ */
const tap = (b: NationalBuilding) =>
  act(() => {
    map.onSelect(null, []);
    map.onNationalSelect(b);
  });
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function open(hash: string) {
  history.replaceState(null, "", hash);
  vi.resetModules(); // 読んだ位置の覚えをテストごとに消す
  const { default: App } = await import("../src/App");
  render(<App />);
  await waitFor(() => expect(screen.getByTestId("map")).toBeTruthy(), { timeout: 20000 });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: unknown, o?: RequestInit) => {
      const url = String(u);
      if (/data\/places\//.test(url)) return places();
      if (/candidates\.geojson/.test(url)) return json({ type: "FeatureCollection", features: [] });
      if (/real\/bundle\.json/.test(url)) return json(bundle);
      if (o?.method === "HEAD") return json({});
      return new Response("", { status: 404 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
});

describe("建物リンクを開いたとき", () => {
  it("位置の読み込みに失敗しても「データがない」とは出さず、読み直して地図に示す", async () => {
    let n = 0;
    places = async () => {
      if (n++ === 0) throw new TypeError("Load failed");
      return json({ "way/101": ["テストビル", 139.7, 35.6] });
    };
    await open("#/sel/way/101");
    await tick(500);
    expect(screen.queryByText(NONE)).toBeNull();
    await tick(5000);
    expect(map.fly).toMatchObject({ lng: 139.7, lat: 35.6 });
    expect(screen.getByRole("link", { name: "テストビル" })).toBeTruthy();
    expect(screen.queryByText(NONE)).toBeNull();
  });

  it("失敗が続いたら失敗と伝え、「もう一度読み込む」で地図に示す", async () => {
    let down = true;
    places = async () => (down ? new Response("", { status: 503 }) : json({ "way/101": ["テストビル", 139.7, 35.6] }));
    await open("#/sel/way/101");
    await tick(20000);
    expect(screen.getByText(FAILED)).toBeTruthy();
    expect(screen.queryByText(NONE)).toBeNull();
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "もう一度読み込む" }));
    await tick(500);
    expect(map.fly).toMatchObject({ lng: 139.7, lat: 35.6 });
    expect(screen.queryByText(FAILED)).toBeNull();
  });

  it("失敗したあと通信が戻ったら、押さなくても地図に示す", async () => {
    let down = true;
    places = async () => (down ? Promise.reject(new TypeError("offline")) : json({ "way/101": ["テストビル", 139.7, 35.6] }));
    await open("#/sel/way/101");
    await tick(20000);
    expect(screen.getByText(FAILED)).toBeTruthy();
    down = false;
    act(() => void window.dispatchEvent(new Event("online")));
    await tick(500);
    expect(map.fly).toMatchObject({ lng: 139.7, lat: 35.6 });
  });

  it("読み込み中は「データがない」と出さず、届いたら地図に示す", async () => {
    let arrive: (r: Response) => void = () => {};
    places = () => new Promise((r) => (arrive = r));
    await open("#/sel/way/101");
    await tick(3000);
    expect(screen.queryByText(NONE)).toBeNull();
    expect(screen.queryByText(FAILED)).toBeNull();
    arrive(json({ "way/101": ["テストビル", 139.7, 35.6] }));
    await tick(100);
    expect(map.fly).toMatchObject({ lng: 139.7, lat: 35.6 });
  });

  it("本当に位置がない建物だけ、場所のデータがないと出す。その後に別の建物を押したら、その建物のカードが出る", async () => {
    places = async () => json({});
    await open("#/sel/way/101");
    await tick(500);
    expect(screen.getByText(NONE)).toBeTruthy();
    tap(other);
    await tick(500);
    expect(screen.queryByText(NONE)).toBeNull();
    expect(screen.getByRole("link", { name: "別のビル" })).toBeTruthy();
    expect(map.selectedNationalCid).toBe("way/999");
  });

  it("読み込みを待つ間に別の建物を押したら、あとから届いてもその建物のまま", async () => {
    let arrive: (r: Response) => void = () => {};
    places = () => new Promise((r) => (arrive = r));
    await open("#/sel/way/101");
    await tick(100);
    tap(other);
    await tick(100);
    arrive(json({ "way/101": ["テストビル", 139.7, 35.6] }));
    await tick(500);
    expect(map.selectedNationalCid).toBe("way/999");
  });

  it("地図で押した建物のURLは位置つき。位置のデータがない建物でも、読み込み直して同じ建物が開く", async () => {
    places = async () => json({});
    await open("#/");
    tap(other);
    await tick(100);
    const url = location.hash;
    expect(url).toBe("#/sel/way/999/130.100000,33.100000");
    cleanup();
    await open(url);
    await tick(500);
    expect(map.selectedNationalCid).toBe("way/999");
    expect(screen.queryByText(NONE)).toBeNull();
  });

  it("対象外の建物を押した案内も、URLは位置つき", async () => {
    places = async () => json({});
    await open("#/");
    act(() => map.onNotice("この建物は対象外です", { lng: 130.2, lat: 33.2 }, { height: null, levels: null, cid: "way/888" }));
    await tick(100);
    expect(location.hash).toBe("#/sel/way/888/130.200000,33.200000");
  });
});
