/**
 * 公開ゲート（仕様書 §2.4 / §5.2 / §11 データ信頼性 / 付録C.7）
 *
 * - 公開されるのは「verified かつ 人のレビュー記録あり かつ 出典がすべて verified」の関係のみ。
 * - AI抽出（ai_candidate）は reviewed_by / reviewed_at がない限り公開しない。
 * - 架空データ（is_fictional）は demo モードでしか公開しない。
 * - 出資比率は値をそのまま扱い、補正・正規化しない（範囲外の値は関係ごと差し止め）。
 *
 * この関数群は publish スクリプト（ビルド時）と、フロントの読み込み時（多重防御）の両方で使う。
 */
import type { Building, Company, Evidence, Relationship } from "./types";

export type BundleMode = "real" | "demo";

export interface WithheldReason {
  relationship_id: string;
  reasons: string[];
}

export function isEvidencePublishable(e: Evidence, mode: BundleMode): boolean {
  return evidenceProblems(e, mode).length === 0;
}

export function evidenceProblems(e: Evidence, mode: BundleMode): string[] {
  const p: string[] = [];
  if (e.evidence_status !== "verified") p.push(`evidence_status=${e.evidence_status}`);
  if (!e.accessed_at) p.push("確認日(accessed_at)なし");
  if (!e.supporting_excerpt_or_fact?.trim()) p.push("根拠要約なし");
  if (mode === "real") {
    if (e.is_fictional || e.source_type === "fictional_demo") p.push("架空出典は実データに使えない");
    if (!e.source_url && e.source_type !== "registry") p.push("出典URLなし");
  }
  return p;
}

export function relationshipProblems(
  r: Relationship,
  evidenceById: Map<string, Evidence>,
  mode: BundleMode,
): string[] {
  const p: string[] = [];
  if (r.verification_status !== "verified") p.push(`verification_status=${r.verification_status}`);
  if (!r.reviewed_by || !r.reviewed_at) p.push("人によるレビュー記録なし");
  if (r.source_ids.length === 0) p.push("出典なし");
  for (const sid of r.source_ids) {
    const e = evidenceById.get(sid);
    if (!e) p.push(`出典 ${sid} が存在しない`);
    else {
      const ep = evidenceProblems(e, mode);
      if (ep.length) p.push(`出典 ${sid}: ${ep.join(", ")}`);
    }
  }
  if (r.role === "other" && !r.role_detail?.trim()) p.push("role=other だが役割名なし");
  if (r.stake_percentage !== null) {
    if (!Number.isFinite(r.stake_percentage) || r.stake_percentage < 0 || r.stake_percentage > 100)
      p.push("出資比率が範囲外");
    if (r.stake_subject === null) p.push("出資比率の対象(stake_subject)が未設定");
  }
  if (r.primary_designation === "primary" && r.role !== "operator") p.push("primary指定はoperatorのみ");
  if (mode === "real" && r.is_fictional) p.push("架空データは実データモードで公開不可");
  return p;
}

export function isRelationshipPublishable(
  r: Relationship,
  evidenceById: Map<string, Evidence>,
  mode: BundleMode,
): boolean {
  return relationshipProblems(r, evidenceById, mode).length === 0;
}

export function isBuildingPublishable(b: Building, mode: BundleMode): boolean {
  if (b.record_status !== "published") return false;
  if (mode === "real" && b.is_fictional) return false;
  return true;
}

export function isCompanyPublishable(c: Company, mode: BundleMode): boolean {
  if (c.record_status !== "published") return false;
  if (mode === "real" && c.is_fictional) return false;
  return true;
}

export interface GateInput {
  buildings: Building[];
  companies: Company[];
  relationships: Relationship[];
  evidence: Evidence[];
}

export interface GateOutput extends GateInput {
  withheld: WithheldReason[];
}

/** 公開可能なものだけを残す。関係が参照する建物・企業も公開状態でなければ差し止める */
export function applyPublishGate(input: GateInput, mode: BundleMode): GateOutput {
  const buildings = input.buildings.filter((b) => isBuildingPublishable(b, mode));
  const companies = input.companies.filter((c) => isCompanyPublishable(c, mode));
  const bIds = new Set(buildings.map((b) => b.building_id));
  const cIds = new Set(companies.map((c) => c.company_id));
  const evidenceById = new Map(input.evidence.map((e) => [e.source_id, e]));

  const withheld: WithheldReason[] = [];
  const relationships: Relationship[] = [];
  for (const r of input.relationships) {
    const reasons = relationshipProblems(r, evidenceById, mode);
    if (!bIds.has(r.building_id)) reasons.push("建物が非公開または存在しない");
    if (!cIds.has(r.company_id)) reasons.push("企業が非公開または存在しない");
    if (reasons.length) withheld.push({ relationship_id: r.relationship_id, reasons });
    else relationships.push(r);
  }
  const usedSources = new Set(relationships.flatMap((r) => r.source_ids));
  for (const b of buildings) b.source_ids.forEach((s) => usedSources.add(s));
  const evidence = input.evidence.filter(
    (e) => usedSources.has(e.source_id) && isEvidencePublishable(e, mode),
  );
  return { buildings, companies, relationships, evidence, withheld };
}
