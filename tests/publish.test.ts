import { describe, expect, it } from "vitest";
import { applyPublishGate, isRelationshipPublishable } from "../src/domain/publish";
import { building, company, evidence, rel } from "./fixtures";

const ev = new Map([["s1", evidence()]]);

describe("公開ゲート", () => {
  it("verified・レビュー済み・出典verified の関係は公開", () => {
    expect(isRelationshipPublishable(rel("1", "A", "owner"), ev, "real")).toBe(true);
  });

  it.each([
    ["under_review", { verification_status: "under_review" as const }],
    ["stale", { verification_status: "stale" as const }],
    ["出典なし", { source_ids: [] }],
    ["存在しない出典", { source_ids: ["nope"] }],
    ["AI抽出でレビュー記録なし", { extraction_method: "ai_candidate" as const, reviewed_by: null, reviewed_at: null }],
    ["比率の対象なし", { stake_percentage: 30, stake_subject: null }],
    ["比率が範囲外", { stake_percentage: 120, stake_subject: "building" as const }],
    ["role=other で役割名なし", { role: "other" as const }],
    ["架空データ", { is_fictional: true }],
  ])("%s は実データで公開しない", (_label, over) => {
    expect(isRelationshipPublishable(rel("1", "A", "owner", over), ev, "real")).toBe(false);
  });

  it("出典が未確認・URLなし・架空なら関係も公開しない", () => {
    for (const e of [
      evidence("s1", { evidence_status: "under_review" }),
      evidence("s1", { source_url: null }),
      evidence("s1", { source_type: "fictional_demo" }),
    ]) {
      expect(isRelationshipPublishable(rel("1", "A", "owner"), new Map([["s1", e]]), "real")).toBe(false);
    }
  });

  it("非公開の建物・企業への関係は差し止め、理由を記録", () => {
    const out = applyPublishGate(
      {
        buildings: [building("1"), building("2", { record_status: "under_review" })],
        companies: [company("A"), company("B", null, { record_status: "draft" })],
        relationships: [rel("1", "A", "owner"), rel("2", "A", "owner"), rel("1", "B", "owner")],
        evidence: [evidence()],
      },
      "real",
    );
    expect(out.relationships).toHaveLength(1);
    expect(out.withheld).toHaveLength(2);
    expect(out.withheld[0].reasons.join()).toContain("建物");
    expect(out.buildings.map((b) => b.building_id)).toEqual(["1"]);
  });

  it("実データモードでは架空の建物・企業を除外し、デモモードでは許可", () => {
    const input = {
      buildings: [building("1", { is_fictional: true })],
      companies: [company("A", "#000000", { is_fictional: true })],
      relationships: [rel("1", "A", "owner", { is_fictional: true })],
      evidence: [evidence("s1", { is_fictional: true, source_type: "fictional_demo", source_url: null })],
    };
    expect(applyPublishGate(input, "real").relationships).toHaveLength(0);
    expect(applyPublishGate(input, "demo").relationships).toHaveLength(1);
  });

  it("出資比率の値を書き換えない", () => {
    const r = rel("1", "A", "investor", { stake_percentage: 33.3, stake_subject: "spc" });
    const out = applyPublishGate({ buildings: [building("1")], companies: [company("A")], relationships: [r], evidence: [evidence()] }, "real");
    expect(out.relationships[0].stake_percentage).toBe(33.3);
  });
});
