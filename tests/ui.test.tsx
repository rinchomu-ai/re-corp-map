import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { FilterBar } from "../src/components/FilterBar";
import { BuildingCard } from "../src/components/BuildingCard";
import type { MapMode } from "../src/domain/logic";
import type { ViewModel } from "../src/viewModel";
import type { CandidateFeature } from "../src/data/load";
import { building, company, evidence, rel } from "./fixtures";

afterEach(cleanup);

const companies = [company("A", "#0000ff", { name: "会社A" }), company("B", "#00ff00", { name: "建設B" })];
const rels = [rel("1", "A", "operator", { primary_designation: "primary" }), rel("1", "B", "general_contractor"), rel("2", "B", "developer")];

const companies3 = [...companies, company("C", "#ff00ff", { name: "不動産C" })];

function renderBar(mode: MapMode, onChange = vi.fn()) {
  render(
    <FilterBar
      companies={companies3}
      companyCounts={new Map([["A", 1], ["B", 2], ["C", 3]])}
      gcCompanies={[companies[1]]}
      gcCounts={new Map([["B", 1]])}
      gcCompanyIds={new Set(["B"])}
      mode={mode}
      matchedCount={2}
      companyRoles={new Map([["B", new Set(["general_contractor"])], ["A", new Set(["operator"])], ["C", new Set(["owner", "operator", "developer"])]])}
      onChange={onChange}
    />,
  );
  return onChange;
}

describe("FilterBar", () => {
  it("不動産会社の列にゼネコンは出さない", () => {
    renderBar({ kind: "normal" });
    expect(screen.getByRole("button", { name: /不動産C/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /建設B/ })).toBeNull();
  });

  it("不動産会社を選ぶと企業フィルター、再度押すと解除", () => {
    const on = renderBar({ kind: "normal" });
    fireEvent.click(screen.getByRole("button", { name: /不動産C/ }));
    expect(on).toHaveBeenCalledWith({ kind: "company", companyId: "C", roles: null });
    cleanup();
    const on2 = renderBar({ kind: "company", companyId: "C", roles: null });
    fireEvent.click(screen.getByRole("button", { name: /不動産C/ }));
    expect(on2).toHaveBeenCalledWith({ kind: "normal" });
  });

  it("ゼネコンのタブではゼネコンだけが並び、選ぶとゼネコン絞り込み（施工のみ）", () => {
    const on = renderBar({ kind: "normal" });
    fireEvent.click(screen.getByRole("tab", { name: /ゼネコン/ }));
    expect(screen.queryByRole("button", { name: /不動産C/ })).toBeNull();
    const b = screen.getByRole("button", { name: /建設B/ });
    expect(b.textContent).toContain("1"); // 施工としての件数
    fireEvent.click(b);
    expect(on).toHaveBeenCalledWith({ kind: "gc", companyId: "B" });
  });

  it("役割ボタンはデータがある役割だけ出し、施工はゼネコン側で扱う", () => {
    renderBar({ kind: "company", companyId: "C", roles: null });
    expect(screen.getByRole("button", { name: "運営" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "所有・開発" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "施工" })).toBeNull();
    expect(screen.queryByRole("button", { name: "投資" })).toBeNull();
    cleanup();
    renderBar({ kind: "company", companyId: "A", roles: null });
    expect(screen.queryByRole("group", { name: "対象とする役割" })).toBeNull();
  });

  it("役割を外すと役割限定フィルターになる", () => {
    const on = renderBar({ kind: "company", companyId: "C", roles: null });
    fireEvent.click(screen.getByRole("button", { name: "運営" }));
    expect(on.mock.calls[0][0].roles).toEqual(["owner", "developer"]);
  });

  it("ゼネコン選択中は『建てた建物』として件数を表示", () => {
    renderBar({ kind: "gc", companyId: "B" });
    expect(screen.getByText(/が建てた建物/)).toBeTruthy();
    expect(screen.getByRole("tab", { name: /ゼネコン/ }).getAttribute("aria-selected")).toBe("true");
  });
});

function feature(fid: number, name: string | null): CandidateFeature {
  return {
    type: "Feature",
    id: fid,
    properties: { fid, candidate_id: `osm:way/${fid}`, name, address: null, height_m: null, levels: null, coverage_status: "building_candidate", dup: null, render_height: 10, render_min_height: 0, render_height_basis: "default", src_ver: "v" },
    geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
  };
}

function vm(): ViewModel {
  const b1 = building("1", { name: "確認済みビル", address: "渋谷区1-1" });
  return {
    featureByFid: new Map([
      [10, feature(10, "OSM名")],
      [11, feature(11, "候補だけの建物")],
    ]),
    buildingByFid: new Map([[10, b1]]),
    buildingById: new Map([["1", b1]]),
    relsByBuilding: new Map([["1", rels.filter((r) => r.building_id === "1")]]),
    companyById: new Map(companies.map((c) => [c.company_id, c])),
    evidenceById: new Map([["s1", evidence()]]),
  } as unknown as ViewModel;
}

describe("BuildingCard", () => {
  it("建物レコードは運営会社・施工会社・確認日・詳細リンクを表示", () => {
    render(<BuildingCard vm={vm()} fid={10} nearby={[]} today="2026-11-04" isDemo={false} onClose={() => {}} onPick={() => {}} />);
    expect(screen.getByRole("heading", { name: "確認済みビル" })).toBeTruthy();
    expect(screen.getByText("会社A")).toBeTruthy();
    expect(screen.getByText("建設B")).toBeTruthy();
    expect(screen.getByText("2026-11-01")).toBeTruthy();
    expect(screen.getByRole("link", { name: "詳細を見る" }).getAttribute("href")).toBe("#/building/1");
  });

  it("建物候補は『企業関係未確認』を表示し、関係なしとは表示しない", () => {
    render(<BuildingCard vm={vm()} fid={11} nearby={[]} today="2026-11-04" isDemo={false} onClose={() => {}} onPick={() => {}} />);
    expect(screen.getByText("企業関係未確認")).toBeTruthy();
    expect(screen.getByText(/関係が「ない」という意味ではありません/)).toBeTruthy();
    expect(screen.queryByText("運営会社")).toBeNull();
  });

  it("付近の候補リストから別の建物を選べる", () => {
    const pick = vi.fn();
    render(<BuildingCard vm={vm()} fid={10} nearby={[10, 11]} today="2026-11-04" isDemo={false} onClose={() => {}} onPick={pick} />);
    fireEvent.click(screen.getByRole("button", { name: "候補だけの建物" }));
    expect(pick).toHaveBeenCalledWith(11);
  });
});
