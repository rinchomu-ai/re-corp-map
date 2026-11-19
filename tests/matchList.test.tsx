import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { buildColorPlan, type MapMode } from "../src/domain/logic";
import { buildHintIndex, hintMatches, type HintsFile } from "../src/domain/hints";
import { distanceKm, formatDistance, matchRows, sortRows, UNNAMED_BUILDING, type MatchRow } from "../src/domain/matchList";
import { LIST_PAGE, MatchList } from "../src/components/MatchList";
import { building, company, rel } from "./fixtures";

afterEach(cleanup);

const TODAY = "2026-11-17";
const buildings = [
  building("1", { name: "近いビル", latitude: 35.681, longitude: 139.767 }),
  building("2", { name: "", address: "東京都港区1-1", latitude: 35.66, longitude: 139.73 }),
  building("3", { name: "遠いビル", latitude: 35.0, longitude: 135.0 }),
  building("4", { name: "形状なしビル", latitude: 35.7, longitude: 139.8 }),
];
const rels = [
  rel("1", "M", "owner"),
  rel("1", "M", "operator"),
  rel("2", "M", "developer"),
  rel("3", "M", "owner", { valid_to: "2020-01-01" }), // 過去の関係：地図でも強調しない
  rel("3", "M", "general_contractor"), // 施工は期間で除外しない
  rel("4", "M", "owner"),
  rel("1", "X", "owner"),
];
const fids = new Map([
  ["1", [10]],
  ["2", [20]],
  ["3", [30]],
]);
const pos = new Map<number, [number, number]>([
  [10, [139.767, 35.681]],
  [20, [139.73, 35.66]],
  [30, [135.0, 35.0]],
]);
const hintsFile: HintsFile = {
  generated_at: "",
  buildings: {
    "way/100": {
      building_label: "参考ビル",
      wikidata_item: "Q100",
      lng: 139.77,
      lat: 35.68,
      items: [{ key: "a", role: "owner", role_label: "所有", company: "日本ビルファンド投資法人", company_wikidata: "Q9", valid_from: null, valid_to: null, reference_urls: [], flags: [] }],
    },
    "way/101": {
      building_label: "",
      wikidata_item: "Q101",
      lng: null,
      lat: null,
      items: [{ key: "b", role: "owner", role_label: "所有", company: "日本ビルファンド投資法人", company_wikidata: "Q9", valid_from: null, valid_to: null, reference_urls: [], flags: [] }],
    },
    "way/102": {
      building_label: "別会社ビル",
      wikidata_item: "Q102",
      lng: 139.7,
      lat: 35.6,
      items: [{ key: "c", role: "owner", role_label: "所有", company: "別の会社", company_wikidata: "Q8", valid_from: null, valid_to: null, reference_urls: [], flags: [] }],
    },
  },
};
const hints = buildHintIndex(hintsFile);
const center = { lng: 139.767, lat: 35.681 };

function rows(mode: MapMode, withHints = true) {
  return matchRows({
    mode,
    buildingById: new Map(buildings.map((b) => [b.building_id, b])),
    relationships: rels,
    fidsByBuilding: fids,
    positionOfFid: (f) => pos.get(f) ?? null,
    hints: withHints ? hints : null,
    today: TODAY,
    center,
  });
}

describe("matchRows（絞り込み中の建物一覧）", () => {
  it("地図で強調される建物と同じものを出す（確認済み）", () => {
    const mode: MapMode = { kind: "company", companyId: "M", roles: null };
    const plan = buildColorPlan(mode, buildings, rels, [company("M"), company("X")], TODAY);
    const r = rows(mode);
    expect(new Set(r.filter((x) => x.verified).map((x) => x.buildingId))).toEqual(plan.matched);
  });

  it("役割を絞ると、一覧も同じ役割だけになる", () => {
    const r = rows({ kind: "company", companyId: "M", roles: ["developer"] });
    expect(r.map((x) => x.buildingId)).toEqual(["2"]);
    expect(r[0].roles).toEqual(["開発"]);
  });

  it("役割をまとめて出し、過去の所有は出さず施工は残す", () => {
    const r = rows({ kind: "company", companyId: "M", roles: null });
    expect(r.find((x) => x.buildingId === "1")!.roles).toEqual(["所有", "運営"]);
    expect(r.find((x) => x.buildingId === "3")!.roles).toEqual(["施工"]);
  });

  it("名前がなければ住所、それもなければ「名称未登録の建物」", () => {
    const r = rows({ kind: "company", companyId: "M", roles: null });
    expect(r.find((x) => x.buildingId === "2")!.label).toBe("東京都港区1-1");
    const q = rows({ kind: "company", companyId: "wd:Q9", roles: null });
    expect(q.find((x) => x.cid === "way/101")!.label).toBe(UNNAMED_BUILDING);
  });

  it("地図の中心から近い順。位置の分からない建物は最後", () => {
    const r = rows({ kind: "company", companyId: "M", roles: null });
    expect(r.map((x) => x.buildingId)).toEqual(["1", "4", "2", "3"]);
    expect(r[0].distanceKm).toBeLessThan(0.01);
    const q = rows({ kind: "company", companyId: "wd:Q9", roles: null });
    expect(q.map((x) => x.cid)).toEqual(["way/100", "way/101"]);
    expect(q[1].distanceKm).toBeNull();
  });

  it("形状のない確認済み建物は fid なし（詳細ページへのリンクにする）", () => {
    const r = rows({ kind: "company", companyId: "M", roles: null });
    expect(r.find((x) => x.buildingId === "4")!.fid).toBeUndefined();
    expect(r.find((x) => x.buildingId === "1")!.fid).toBe(10);
  });

  it("参考情報（未検証）の REIT：地図の強調と同じ建物を、未検証として出す", () => {
    const mode: MapMode = { kind: "company", companyId: "wd:Q9", roles: null };
    const r = rows(mode);
    expect(new Set(r.map((x) => x.cid))).toEqual(hintMatches(hints, mode, TODAY));
    expect(r.every((x) => !x.verified)).toBe(true);
  });

  it("参考情報を表示しない設定なら、未検証の建物は出さない", () => {
    expect(rows({ kind: "company", companyId: "wd:Q9", roles: null }, false)).toEqual([]);
  });

  it("ゼネコン絞り込み：地図と同じく施工の建物だけを、施工として出す", () => {
    const mode: MapMode = { kind: "gc", companyId: "M" };
    const plan = buildColorPlan(mode, buildings, rels, [company("M"), company("X")], TODAY);
    const r = rows(mode);
    expect(new Set(r.map((x) => x.buildingId))).toEqual(plan.matched);
    expect(r.map((x) => x.buildingId)).toEqual(["3"]);
    expect(r[0].roles).toEqual(["施工"]);
  });

  it("ゼネコン絞り込み（参考情報）：施工の参考情報だけを未検証として出す", () => {
    const gcHints = buildHintIndex({
      generated_at: "",
      buildings: {
        "way/200": { building_label: "施工ビル", wikidata_item: "Q200", lng: 139.76, lat: 35.68, items: [{ key: "g", role: "general_contractor", role_label: "施工会社", company: "建設G", company_wikidata: "Q7", valid_from: null, valid_to: "2000-01-01", reference_urls: [], flags: [] }] },
        "way/201": { building_label: "所有ビル", wikidata_item: "Q201", lng: 139.76, lat: 35.68, items: [{ key: "o", role: "owner", role_label: "所有", company: "建設G", company_wikidata: "Q7", valid_from: null, valid_to: null, reference_urls: [], flags: [] }] },
      },
    });
    const mode: MapMode = { kind: "gc", companyId: "wd:Q7" };
    const r = matchRows({ mode, buildingById: new Map(), relationships: [], fidsByBuilding: new Map(), positionOfFid: () => null, hints: gcHints, today: TODAY, center });
    expect(new Set(r.map((x) => x.cid))).toEqual(hintMatches(gcHints, mode, TODAY));
    expect(r.map((x) => [x.cid, x.verified, x.roles])).toEqual([["way/200", false, ["施工会社"]]]);
  });

  it("特定の会社を選んでいないとき（すべて・REITすべて）は一覧を作らない", () => {
    expect(rows({ kind: "normal" })).toEqual([]);
    expect(rows({ kind: "reit" })).toEqual([]);
  });

  it("並べ直しは中心が変わっても元の配列を変えない", () => {
    const r = rows({ kind: "company", companyId: "M", roles: null });
    const far = sortRows(r, { lng: 135.0, lat: 35.0 });
    expect(far[0].buildingId).toBe("3");
    expect(r[0].buildingId).toBe("1");
  });

  it("距離の表示", () => {
    expect(distanceKm({ lng: 139.767, lat: 35.681 }, { lng: 139.767, lat: 35.69 })).toBeCloseTo(1.0, 0);
    expect(formatDistance(0.234)).toBe("約230m");
    expect(formatDistance(3.21)).toBe("約3.2km");
    expect(formatDistance(null)).toBe("位置不明");
  });
});

function row(i: number, over: Partial<MatchRow> = {}): MatchRow {
  return { key: `b:${i}`, verified: true, label: `ビル${i}`, roles: ["所有"], lng: 139.7, lat: 35.6, distanceKm: i / 10, buildingId: String(i), fid: i, ...over };
}

describe("MatchList（一覧の表示）", () => {
  it("件数と未検証の印を出し、行をタップすると onPick", () => {
    const onPick = vi.fn();
    render(
      <MatchList rows={[row(1), row(2, { key: "h:way/2", verified: false, fid: undefined, buildingId: undefined, cid: "way/2", roles: ["所有", "運営"] })]} resetKey="a" byDistance onPick={onPick} />,
    );
    expect(screen.getByText("2棟")).toBeTruthy();
    expect(screen.getByText(/うち未検証 1/)).toBeTruthy();
    expect(screen.getAllByText("未検証")).toHaveLength(1);
    expect(screen.getByText("所有・運営")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /ビル2/ }));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ cid: "way/2" }));
  });

  it("位置の分からない行は押せない。形状のない確認済みは詳細ページへのリンク", () => {
    render(
      <MatchList
        rows={[row(1, { fid: undefined }), row(2, { key: "h:x", verified: false, fid: undefined, buildingId: undefined, cid: "x", lng: null, lat: null, distanceKm: null })]}
        resetKey="a"
        byDistance
        onPick={vi.fn()}
      />,
    );
    expect(screen.getByRole("link", { name: /ビル1/ }).getAttribute("href")).toBe("#/building/1");
    expect(screen.queryByRole("button", { name: /ビル2/ })).toBeNull();
    expect(screen.getByText("位置不明")).toBeTruthy();
  });

  it("多いときは一部だけ出し「もっと見る」で続きを出す", () => {
    const many = Array.from({ length: LIST_PAGE + 5 }, (_, i) => row(i + 1));
    render(<MatchList rows={many} resetKey="a" byDistance onPick={vi.fn()} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(LIST_PAGE);
    fireEvent.click(screen.getByRole("button", { name: /もっと見る（残り 5棟）/ }));
    expect(screen.getAllByRole("listitem")).toHaveLength(LIST_PAGE + 5);
  });

  it("畳める", () => {
    render(<MatchList rows={[row(1)]} resetKey="a" byDistance onPick={vi.fn()} />);
    const toggle = screen.getByRole("button", { name: /建物の一覧/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("listitem")).toBeNull();
  });
});
