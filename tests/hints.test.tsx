import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { HintsProvider, HintsSection } from "../src/components/Hints";
import { splitHints, type HintsFile } from "../src/domain/hints";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const file = {
  generated_at: "x",
  buildings: {
    "way/1": {
      building_label: "テストビル",
      wikidata_item: "Q1",
      lng: 139.7,
      lat: 35.66,
      items: [{ key: "owner|Q2", role: "owner", role_label: "所有者", company: "テスト社", company_wikidata: "Q2", valid_from: null, valid_to: null, reference_urls: ["https://example.com/a"], flags: [] }],
    },
  },
};

describe("未検証の参考情報", () => {
  it("該当建物では『未検証』の注記付きで表示する", async () => {
    // 起動時は索引、建物を表示すると、その地域の詳細ファイルを読む
    const { index, regions } = splitHints(file as HintsFile);
    const [[region, detail]] = [...regions];
    const fetchMock = vi.fn(async (url: string) => ({ ok: true, json: async () => (url.endsWith("hints/index.json") ? index : url.endsWith(`hints/r/${region}.json`) ? detail : null) }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <HintsProvider>
        <HintsSection cid="osm:way/1" />
      </HintsProvider>,
    );
    await waitFor(() => expect(screen.getByText("テスト社")).toBeTruthy());
    expect(screen.getByText("未検証")).toBeTruthy();
    expect(screen.getByText(/人の確認を行っていない/)).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("link", { name: /出典1/ }).getAttribute("href")).toBe("https://example.com/a"));
    expect(fetchMock.mock.calls.map((c) => String(c[0]).replace(/^.*data\//, ""))).toEqual(["hints/index.json", `hints/r/${region}.json`]);
  });

  it("情報がない建物・読み込み失敗時は何も出さない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
    const { container } = render(
      <HintsProvider>
        <HintsSection cid="way/999" />
      </HintsProvider>,
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(container.textContent).toBe("");
  });
});
