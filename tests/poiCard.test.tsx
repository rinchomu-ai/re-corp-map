import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { NationalCard } from "../src/components/National";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("名前のない建物のカード", () => {
  it("中の施設名から呼び名を出し、推定であることを注記する", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        json: async () => (url.includes("data/names/r/") ? { "way/9": [["テストホテル東京", "tourism=hotel"]] } : null),
      })),
    );
    render(<NationalCard b={{ cid: "way/9", name: null, height: null, levels: 8, building: "yes", lng: 139.767, lat: 35.681 }} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText("テストホテル東京")).toBeTruthy());
    expect(screen.getByText(/中の施設名から推定/)).toBeTruthy();
  });
  it("施設もなければ「名称未登録の建物」のまま", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })));
    render(<NationalCard b={{ cid: "way/10", name: null, height: null, levels: 8, building: "yes", lng: 139.767, lat: 35.681 }} onClose={() => {}} />);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByText("名称未登録の建物")).toBeTruthy();
  });
});
