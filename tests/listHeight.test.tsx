import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MatchList } from "../src/components/MatchList";
import { useHere } from "../src/data/geoAllowed";
import { formatListHeight, listHeight, sortByHeight } from "../src/domain/listHeight";
import type { MatchRow } from "../src/domain/matchList";

const row = (n: number): MatchRow => ({ key: `h:way/${n}`, verified: false, label: `ビル${n}`, roles: ["施工"], lng: 139, lat: 35, distanceKm: n, cid: `way/${n}` });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("一覧の高さ", () => {
  it("実測 → タグ → 資料 → 階数の順に使い、目安はマイナスで区別する", () => {
    expect(listHeight(164.63, 100, 50, null)).toBe(164.6);
    expect(listHeight(null, 100, 50, null)).toBe(100);
    expect(listHeight(null, null, 10, { height: 45, levels: null })).toBe(-45);
    expect(listHeight(null, null, 10, null)).toBe(-33);
    expect(listHeight(1e298, null, null, null)).toBeNull();
    expect([formatListHeight(164.6), formatListHeight(-33), formatListHeight(null)]).toEqual(["164.6m", "約33m（目安）", "高さ不明"]);
  });
  it("高い順。目安も高さで比べ、不明は最後、同じ高さは元の順", () => {
    const h: Record<string, number> = { "way/2": 50, "way/3": -80, "way/4": 50 };
    expect(sortByHeight([1, 2, 3, 4].map(row), (r) => h[r.cid!]).map((r) => r.label)).toEqual(["ビル3", "ビル2", "ビル4", "ビル1"]);
  });
  it("失敗したら近い順のまま知らせ、押し直すと読み直して高い順に並ぶ", async () => {
    let ok = false;
    const f = vi.fn(async () => (ok ? Response.json({ "way/2": 50, "way/3": -80 }) : new Response("", { status: 404 })));
    vi.stubGlobal("fetch", f);
    render(<MatchList rows={[1, 2, 3].map(row)} resetKey="a" byDistance loading onPick={vi.fn()} />);
    const names = () => screen.getAllByRole("listitem").map((l) => l.textContent!.slice(0, 3));
    expect(f).not.toHaveBeenCalled(); // 押すまで読まない
    expect(screen.getByText(/まだ増えます/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "高さ順" }));
    await screen.findByText(/高さを読めませんでした/);
    expect(names()).toEqual(["ビル1", "ビル2", "ビル3"]);
    fireEvent.click(screen.getByRole("button", { name: "現在地から近い順" }));
    ok = true;
    fireEvent.click(screen.getByRole("button", { name: "高さ順" }));
    await waitFor(() => expect(names()).toEqual(["ビル3", "ビル2", "ビル1"]));
    expect(screen.getByText("約80m（目安）")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "現在地から近い順" }));
    expect(names()).toEqual(["ビル1", "ビル2", "ビル3"]);
  });
});

describe("最初の並べ方", () => {
  const setPermission = (state: string, get = vi.fn()) => {
    vi.stubGlobal("navigator", { permissions: { query: async () => ({ state }) }, geolocation: { getCurrentPosition: get } });
    return get;
  };
  const Probe = () => {
    const g = useHere(true);
    return <p>{`現在地:${g.here?.lng ?? "-"}`}</p>;
  };
  it("現在地を許可していなければ、許可を聞かずに「不明」のまま。許可済みなら静かに読む", async () => {
    const no = setPermission("prompt");
    const a = render(<Probe />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText("現在地:-")).toBeTruthy();
    expect(no).not.toHaveBeenCalled();
    a.unmount();
    setPermission("granted", vi.fn((cb) => cb({ coords: { longitude: 129.87, latitude: 32.75 } })));
    render(<Probe />);
    expect(await screen.findByText("現在地:129.87")).toBeTruthy();
  });
  const list = (byDistance: boolean, ask = vi.fn(async () => false)) => <MatchList rows={[1, 2].map(row)} resetKey="a" byDistance={byDistance} onAskHere={ask} onPick={vi.fn()} />;
  const pressed = () => screen.getAllByRole("button").find((b) => b.getAttribute("aria-pressed") === "true")!.textContent;
  it("現在地が分からなければ高さ順。近い順を押すと許可を聞き、断られたら高さ順のまま知らせる", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ "way/2": 50 })));
    const ask = vi.fn(async () => false);
    render(list(false, ask));
    expect(pressed()).toBe("高さ順");
    expect(ask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "現在地から近い順" }));
    expect(ask).toHaveBeenCalledTimes(1);
    await screen.findByText(/現在地が使えないため、高さ順/);
    expect(pressed()).toBe("高さ順");
  });
  it("現在地が分かれば近い順。高さ順を選んだら、現在地が分かっても高さ順のまま", () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    const v = render(list(false));
    v.rerender(list(true));
    expect(pressed()).toBe("現在地から近い順");
    fireEvent.click(screen.getByRole("button", { name: "高さ順" }));
    expect(pressed()).toBe("高さ順");
  });
});
