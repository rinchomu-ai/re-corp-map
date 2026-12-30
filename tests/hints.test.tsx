import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { HintFields, HintsProvider, HintsSection, resetSponsorsCacheForTest } from "../src/components/Hints";
import { resetCompanyNotesForTest } from "../src/components/CompanyNotes";
import { splitHints, type HintsFile } from "../src/domain/hints";

afterEach(() => {
  cleanup();
  resetSponsorsCacheForTest();
  resetCompanyNotesForTest();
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
  it("該当建物では公開資料から集めた情報として表示する（資料に書いてあるものには推定の印を付けない）", async () => {
    // 起動時は索引、建物を表示すると、その建物の詳細をサーバー（/api/detail）に聞く
    const { index, regions } = splitHints(file as HintsFile);
    const [[, detail]] = [...regions];
    const fetchMock = vi.fn(async (url: string) => ({ ok: true, json: async () => (url.endsWith("hints/index.json") ? index : url.startsWith("/api/detail?cid=") ? { b: Object.values(detail.buildings)[0] } : null) }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <HintsProvider>
        <HintsSection cid="osm:way/1" />
      </HintsProvider>,
    );
    await waitFor(() => expect(screen.getByText("テスト社")).toBeTruthy());
    expect(screen.getByText(/公開資料から集めた情報/)).toBeTruthy();
    expect(screen.queryByText("推定")).toBeNull();
    expect(screen.getByText(/人の確認を行っていない/)).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("link", { name: /出典1/ }).getAttribute("href")).toBe("https://example.com/a"));
    // 参考情報の索引 → その建物の詳細（サーバーが件数を確かめて返す）、の順で読む（会社名の補足データなど他のファイルは対象外）
    expect(fetchMock.mock.calls.map((c) => String(c[0]).replace(/^.*data\//, "")).filter((u) => u.startsWith("hints/") || u.startsWith("/api/detail"))).toEqual(["hints/ix/dict.json", "hints/index.json", "/api/detail?cid=way%2F1"]);
  });

  it("所有者がREITなら資産運用会社の株主と比率を会社ごとに出す（出典のまま、合計を補完しない）", async () => {
    const reitFile = {
      generated_at: "x",
      buildings: { "way/2": { ...file.buildings["way/1"], items: [{ ...file.buildings["way/1"].items[0], company: "テスト投資法人" }] } },
    };
    const { index, regions } = splitHints(reitFile as HintsFile);
    const [[, detail]] = [...regions];
    const sponsors = {
      reits: {
        "テスト投資法人": {
          asset_manager: "テスト運用株式会社",
          shareholders: [
            { name: "B社", pct: 35 },
            { name: "A社", pct: 46 },
          ],
          source_url: "https://example.com/am",
          checked_at: "2026-11-10",
        },
      },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({ ok: true, json: async () => (url.endsWith("hints/index.json") ? index : url.startsWith("/api/detail?cid=") ? { b: Object.values(detail.buildings)[0] } : url.endsWith("reit-sponsors.json") ? sponsors : null) })),
    );
    render(
      <HintsProvider>
        <HintsSection cid="way/2" />
      </HintsProvider>,
    );
    await waitFor(() => expect(screen.getByText("46%")).toBeTruthy());
    expect(screen.getByText("35%")).toBeTruthy();
    expect(screen.getByText(/合計は81%で、補完はしていません/)).toBeTruthy();
    expect(screen.getByText(/建物やREITそのものへの出資比率ではありません/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /テスト運用株式会社 会社概要/ }).getAttribute("href")).toBe("https://example.com/am");
  });

  it("概要カードでも、所有者がREITなら運用会社の株主と比率を出す（詳細を開かなくても分かる）", async () => {
    const reitFile = {
      generated_at: "x",
      buildings: { "way/3": { ...file.buildings["way/1"], items: [{ ...file.buildings["way/1"].items[0], company: "カード投資法人" }] } },
    };
    const { index, regions } = splitHints(reitFile as HintsFile);
    const [[, detail]] = [...regions];
    const sponsors = {
      reits: {
        "カード投資法人": { asset_manager: "カード運用株式会社", shareholders: [{ name: "C社", pct: 100 }], source_url: "https://example.com/c", checked_at: "2026-11-10" },
      },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({ ok: true, json: async () => (url.endsWith("hints/index.json") ? index : url.startsWith("/api/detail?cid=") ? { b: Object.values(detail.buildings)[0] } : url.endsWith("reit-sponsors.json") ? sponsors : null) })),
    );
    render(
      <HintsProvider>
        <HintFields cid="way/3" />
      </HintsProvider>,
    );
    await waitFor(() => expect(screen.getByText("100%")).toBeTruthy());
    expect(screen.getAllByText("C社").length).toBe(2); // スポンサーの行と株主の一覧
    expect(screen.getByText(/スポンサー：/)).toBeTruthy();
    expect(screen.getByText(/運用会社への出資比率/)).toBeTruthy();
  });

  it("REITが所有者でなく運営として載っていても、表記ゆれがあっても、スポンサーを出す", async () => {
    const reitFile = {
      generated_at: "x",
      buildings: { "way/4": { ...file.buildings["way/1"], items: [{ ...file.buildings["way/1"].items[0], role: "operator", company: "カード・投資法人" }] } },
    };
    const { index, regions } = splitHints(reitFile as HintsFile);
    const [[, detail]] = [...regions];
    const sponsors = {
      reits: {
        "カード投資法人": { asset_manager: "カード運用株式会社", shareholders: [{ name: "D社", pct: 46 }, { name: "E社", pct: 35 }], source_url: "https://example.com/d", checked_at: "2026-11-17" },
      },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({ ok: true, json: async () => (url.endsWith("hints/index.json") ? index : url.startsWith("/api/detail?cid=") ? { b: Object.values(detail.buildings)[0] } : url.endsWith("reit-sponsors.json") ? sponsors : null) })),
    );
    render(
      <HintsProvider>
        <HintFields cid="way/4" skipRoles={["operator"]} />
      </HintsProvider>,
    );
    await waitFor(() => expect(screen.getByText(/スポンサー：/)).toBeTruthy());
    expect(screen.getByText(/運用会社の筆頭株主・46%/)).toBeTruthy();
  });

  it("入居している会社があれば「テナント」の行を出し、運営には混ぜない。なければ行を出さない", async () => {
    const it0 = file.buildings["way/1"].items[0];
    const mk = (items: object[]) => ({ generated_at: "x", buildings: { "way/5": { ...file.buildings["way/1"], items } } }) as unknown as HintsFile;
    const show = async (items: object[]) => {
      const { index, regions } = splitHints(mk(items));
      const [[, detail]] = [...regions];
      vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => (url.endsWith("hints/index.json") ? index : url.startsWith("/api/detail?cid=") ? { b: Object.values(detail.buildings)[0] } : null) })));
      return render(
        <HintsProvider>
          <HintFields cid="way/5" />
        </HintsProvider>,
      );
    };
    const a = await show([
      { ...it0, role: "owner", company: "持ち主社" },
      { ...it0, role: "tenant", company: "お店社" },
      { ...it0, role: "operator", company: "区画社", flags: ["特定テナント等事業者"] },
    ]);
    await waitFor(() => expect(screen.getByText("テナント")).toBeTruthy());
    await waitFor(() => expect(screen.queryByText("運営会社")).toBeNull());
    expect(screen.getByText("ほか1社")).toBeTruthy();
    a.unmount();
    await show([{ ...it0, role: "owner", company: "持ち主社" }]);
    await waitFor(() => expect(screen.getByText("持ち主社")).toBeTruthy());
    expect(screen.queryByText("テナント")).toBeNull();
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

import { isEstimatedItem } from "../src/domain/hints";
describe("推定の見分け", () => {
  it("位置だけ・同名の法人・ブランドから推したものだけ推定にする", () => {
    expect(isEstimatedItem({ source: "research", flags: ["個別調査：未確認（位置だけで対応・名前の確認なし）。"] })).toBe(true);
    expect(isEstimatedItem({ source: "research", flags: ["個別調査：未確認：ビル名と同じ名前の法人（…）"] })).toBe(true);
    expect(isEstimatedItem({ source: "brand", flags: [] })).toBe(true);
    expect(isEstimatedItem({ source: "official_site", flags: ["大林組の公式サイトの施工実績から（2021年竣工）"] })).toBe(false);
    expect(isEstimatedItem({ source: "jawiki", flags: ["ウィキペディアの施設記事の情報欄から自動取得（未確認）"] })).toBe(false);
  });
});
