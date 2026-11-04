import { describe, expect, it } from "vitest";
import {
  buildColorPlan,
  companyFilterBuildings,
  DIMMED_COLOR,
  FILTER_HIGHLIGHT_COLOR,
  formatStake,
  generalContractorBuildings,
  generalContractorCompanies,
  NEUTRAL_VERIFIED_COLOR,
  normalColorState,
  primaryOperatorId,
  UNVERIFIED_COLOR,
} from "../src/domain/logic";
import { building, company, rel } from "./fixtures";

const TODAY = "2026-11-04";
const companies = [company("A", "#0000ff"), company("B", "#00ff00"), company("G", "#ff00ff")];
const byId = new Map(companies.map((c) => [c.company_id, c]));

describe("通常時の色（§4.3）", () => {
  it("主たる運営会社が1社確定していればその会社の色", () => {
    const s = normalColorState(building("1"), [rel("1", "A", "operator", { primary_designation: "primary" })], byId, TODAY);
    expect(s).toEqual({ kind: "brand", color: "#0000ff", companyId: "A" });
  });

  it("複数運営会社で主たる会社が判定できなければ中立色", () => {
    const rels = [rel("1", "A", "operator"), rel("1", "B", "operator")];
    expect(normalColorState(building("1"), rels, byId, TODAY).kind).toBe("neutral_verified");
  });

  it("primary 指定が2社あれば判定不能として中立色", () => {
    const rels = [
      rel("1", "A", "operator", { primary_designation: "primary" }),
      rel("1", "B", "operator", { primary_designation: "primary" }),
    ];
    expect(primaryOperatorId(rels, TODAY)).toBeNull();
  });

  it("運営以外の関係しかなければ中立色（運営会社不明）", () => {
    expect(normalColorState(building("1"), [rel("1", "A", "developer")], byId, TODAY).kind).toBe("neutral_verified");
  });

  it("期限切れの運営関係は色の根拠にしない", () => {
    const rels = [rel("1", "A", "operator", { primary_designation: "primary", valid_to: "2020-12-31" })];
    expect(normalColorState(building("1"), rels, byId, TODAY).kind).toBe("neutral_verified");
  });

  it("関係が未確認の建物は『未確認』、調査済みで確認できない建物は『調査済み』で区別", () => {
    expect(normalColorState(building("1"), [], byId, TODAY).kind).toBe("unverified");
    const done = building("2", { relationship_review: { status: "completed", completed_at: TODAY, note: null } });
    expect(normalColorState(done, [], byId, TODAY).kind).toBe("researched_none");
  });

  it("建物レコードのない候補は未確認", () => {
    expect(normalColorState(undefined, [], byId, TODAY).kind).toBe("unverified");
  });
});

describe("企業別フィルター（§2.6）", () => {
  const rels = [
    rel("1", "A", "developer"),
    rel("2", "A", "owner"),
    rel("3", "A", "general_contractor", { valid_to: "2010-01-01" }), // 施工は過去でも対象
    rel("4", "A", "operator", { valid_to: "2020-01-01" }), // 期限切れ運営は対象外
    rel("5", "B", "operator"),
    rel("1", "A", "operator"), // 同一建物の複数該当
  ];

  it("全役割で確認済みの関係建物をすべて含み、同一建物は1件", () => {
    expect([...companyFilterBuildings("A", rels, TODAY)].sort()).toEqual(["1", "2", "3"]);
  });

  it("役割を限定できる", () => {
    expect([...companyFilterBuildings("A", rels, TODAY, ["owner"])]).toEqual(["2"]);
  });

  it("他社の建物・グループ会社は含めない（company_id 完全一致のみ）", () => {
    expect(companyFilterBuildings("G", rels, TODAY).size).toBe(0);
  });

  it("フィルター時は該当を強調色、それ以外を減色。解除で通常色に戻る", () => {
    const bs = ["1", "2", "3", "4", "5"].map((id) => building(id));
    const on = buildColorPlan({ kind: "company", companyId: "A", roles: null }, bs, rels, companies, TODAY);
    expect(on.colors.get("1")).toBe(FILTER_HIGHLIGHT_COLOR);
    expect(on.colors.get("5")).toBe(DIMMED_COLOR);
    expect(on.candidateColor).toBe(DIMMED_COLOR);
    const off = buildColorPlan({ kind: "normal" }, bs, rels, companies, TODAY);
    expect(off.matched).toBeNull();
    expect(off.colors.get("5")).toBe(NEUTRAL_VERIFIED_COLOR);
    expect(off.candidateColor).toBe(UNVERIFIED_COLOR);
  });
});

describe("ゼネコン絞り込み（§2.7）", () => {
  const rels = [
    rel("1", "A", "general_contractor", { jv: { jv_name: "A・B JV", member_role_note: null } }),
    rel("1", "B", "general_contractor", { jv: { jv_name: "A・B JV", member_role_note: null } }),
    rel("2", "A", "developer"), // 施工以外は対象外
    rel("3", "A", "owner"),
    rel("4", "B", "general_contractor"),
  ];

  it("施工会社として確認された建物だけ", () => {
    expect([...generalContractorBuildings("A", rels)]).toEqual(["1"]);
  });

  it("JVは構成会社ごとの関係レコードに従う", () => {
    expect([...generalContractorBuildings("B", rels)].sort()).toEqual(["1", "4"]);
  });

  it("企業フィルター（全役割）とは結果が異なる", () => {
    expect(companyFilterBuildings("A", rels, TODAY).size).toBe(3);
    expect(generalContractorBuildings("A", rels).size).toBe(1);
  });

  it("選択肢は施工関係が確認された企業のみ", () => {
    const list = generalContractorCompanies(companies, [rel("1", "A", "developer"), rel("2", "B", "general_contractor")]);
    expect(list.map((c) => c.company_id)).toEqual(["B"]);
  });
});

describe("出資比率", () => {
  it("記録された値だけを表示し、不明は null（100%補完しない）", () => {
    expect(formatStake(rel("1", "A", "investor", { stake_percentage: 49, stake_subject: "building" }))).toBe("49%");
    expect(formatStake(rel("1", "A", "investor"))).toBeNull();
  });
});
