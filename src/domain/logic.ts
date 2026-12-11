/**
 * 表示判定ロジック（仕様書 §4.3）。UI・地図SDKから独立した純粋関数。
 */
import { isLastingRole, type Building, type Company, type Relationship, type Role } from "./types";

export const FILTER_HIGHLIGHT_COLOR = "#e5243b"; // 企業フィルター状態色（ブランド色ではない）
export const GC_HIGHLIGHT_COLOR = "#e5243b"; // ゼネコン絞り込みも同じ「該当」状態色（凡例で区別）
export const NEUTRAL_VERIFIED_COLOR = "#5b8fd6"; // 確認済みだが主たる運営会社が不明（情報なしのグレーと区別する青）
export const INFO_COLOR = "#d8c9a8"; // 参考情報（未検証）の企業情報がある建物。会社の色が決まらないもの（会社の色と紛れないベージュ。2026-11-24 青から変更）
export const NAMED_COLOR = "#c8e6d4"; // 建物名だけ判明（中の施設の名前から。会社は未調査）。押して情報を送れる（2026-11-29 追加）
export const UNVERIFIED_COLOR = "#e4e7ec"; // 企業関係未確認（建物候補）
export const DIMMED_COLOR = "#eef0f3"; // フィルター時の対象外
export const HINT_MATCH_COLOR = "#ff8a00"; // 未検証の参考情報でフィルターに該当（確認済みの赤と区別）
export const NON_TARGET_COLOR = "#f4f5f7"; // 建物候補の対象外（住宅・小規模等）。表示のみ
export const SELECTED_COLOR = "#111827"; // 選んでいる建物（三井不動産・清水建設の青と紛れないよう、ほぼ黒。2026-11-24 青から変更）

export function isActive(r: Relationship, today: string): boolean {
  if (r.valid_from && r.valid_from > today) return false;
  if (r.valid_to && r.valid_to < today) return false;
  return true;
}

export function relationshipsByBuilding(rels: Relationship[]): Map<string, Relationship[]> {
  const m = new Map<string, Relationship[]>();
  for (const r of rels) {
    const arr = m.get(r.building_id);
    if (arr) arr.push(r);
    else m.set(r.building_id, [r]);
  }
  return m;
}

/**
 * 主たる運営会社。primary 指定（根拠付き）の有効な運営関係がちょうど1社のときのみ返す。
 * 複数運営会社で主たる会社を判定できない場合は null（中立色）。
 */
export function primaryOperatorId(buildingRels: Relationship[], today: string): string | null {
  const primaries = new Set(
    buildingRels
      .filter((r) => r.role === "operator" && r.primary_designation === "primary" && isActive(r, today))
      .map((r) => r.company_id),
  );
  return primaries.size === 1 ? [...primaries][0] : null;
}

export type NormalColorState =
  | { kind: "brand"; color: string; companyId: string }
  | { kind: "neutral_verified" } // 関係は確認済みだが主たる運営会社が不明
  | { kind: "researched_none" } // 調査済みだが公開情報で確認できず（関係なしではない）
  | { kind: "unverified" }; // 企業関係未確認

export function normalColorState(
  building: Building | undefined,
  buildingRels: Relationship[],
  companiesById: Map<string, Company>,
  today: string,
): NormalColorState {
  if (!building) return { kind: "unverified" };
  if (buildingRels.length === 0) {
    return building.relationship_review.status === "completed"
      ? { kind: "researched_none" }
      : { kind: "unverified" };
  }
  const opId = primaryOperatorId(buildingRels, today);
  const color = opId ? companiesById.get(opId)?.display_color?.value : undefined;
  if (opId && color) return { kind: "brand", color, companyId: opId };
  return { kind: "neutral_verified" };
}

export function colorForState(s: NormalColorState): string {
  switch (s.kind) {
    case "brand":
      return s.color;
    case "neutral_verified":
    case "researched_none":
      return NEUTRAL_VERIFIED_COLOR;
    case "unverified":
      return UNVERIFIED_COLOR;
  }
}

/**
 * 企業別フィルター（全役割）。公開済み・有効な関係のうち、選択企業かつ指定役割のものを持つ建物。
 * 同一建物に複数該当があっても建物は1件。親子会社の自動同一視はしない（company_id 完全一致のみ）。
 */
export function companyFilterBuildings(
  companyId: string,
  rels: Relationship[],
  today: string,
  roles: readonly Role[] | null = null,
): Set<string> {
  const out = new Set<string>();
  for (const r of rels) if (companyFilterRelMatches(r, companyId, today, roles)) out.add(r.building_id);
  return out;
}

/** 企業別フィルターで、この関係が該当するか（地図の強調と建物一覧で同じ判定を使う） */
export function companyFilterRelMatches(r: Relationship, companyId: string, today: string, roles: readonly Role[] | null = null): boolean {
  if (r.company_id !== companyId) return false;
  if (roles && !roles.includes(r.role)) return false;
  // 施工実績は竣工後も事実として残るため有効期間で除外しない。それ以外は有効な関係のみ。
  return isLastingRole(r.role) || isActive(r, today);
}

/**
 * ゼネコン絞り込み。role = general_contractor の確認済み関係のみ。
 * 他役割（開発・所有・運営等）での関係は対象外。JV構成会社は、その会社自身の関係レコードがある場合のみ。
 */
export function generalContractorBuildings(companyId: string, rels: Relationship[]): Set<string> {
  const out = new Set<string>();
  for (const r of rels) {
    if (r.company_id === companyId && r.role === "general_contractor") out.add(r.building_id);
  }
  return out;
}

/** ゼネコン絞り込みの選択肢：施工関係が1件以上確認された企業のみ */
export function generalContractorCompanies(companies: Company[], rels: Relationship[]): Company[] {
  const ids = new Set(rels.filter((r) => r.role === "general_contractor").map((r) => r.company_id));
  return companies.filter((c) => ids.has(c.company_id));
}

/** 企業ごとの関連建物数（フィルターチップの並び順・件数表示用） */
export function companyBuildingCounts(rels: Relationship[], today: string): Map<string, number> {
  const sets = new Map<string, Set<string>>();
  for (const r of rels) {
    if (!isLastingRole(r.role) && !isActive(r, today)) continue;
    let s = sets.get(r.company_id);
    if (!s) sets.set(r.company_id, (s = new Set()));
    s.add(r.building_id);
  }
  return new Map([...sets].map(([k, v]) => [k, v.size]));
}

export type MapMode =
  | { kind: "normal" }
  | { kind: "company"; companyId: string; roles: Role[] | null }
  | { kind: "gc"; companyId: string }
  /** REIT（投資法人）が所有する建物だけを強調 */
  | { kind: "reit" }
  /** 建物の区分（分譲・賃貸・オフィスなど。domain/tenure.ts のコード）で絞る */
  | { kind: "tenure"; kinds: string[] };

/** REIT（不動産投資法人）の名前か */
export function isReitName(name: string | null | undefined): boolean {
  return !!name && name.includes("投資法人");
}

export interface ColorPlan {
  /** building_id -> 色 */
  colors: Map<string, string>;
  /** フィルター該当の building_id */
  matched: Set<string> | null;
  /** 建物レコードを持たない候補の色 */
  candidateColor: string;
}

export function buildColorPlan(
  mode: MapMode,
  buildings: Building[],
  rels: Relationship[],
  companies: Company[],
  today: string,
): ColorPlan {
  const byB = relationshipsByBuilding(rels);
  const companiesById = new Map(companies.map((c) => [c.company_id, c]));
  const colors = new Map<string, string>();
  let matched: Set<string> | null = null;
  if (mode.kind === "company") matched = companyFilterBuildings(mode.companyId, rels, today, mode.roles);
  if (mode.kind === "gc") matched = generalContractorBuildings(mode.companyId, rels);
  if (mode.kind === "tenure") matched = new Set();
  if (mode.kind === "reit")
    matched = new Set(rels.filter((r) => r.role === "owner" && isActive(r, today) && isReitName(companiesById.get(r.company_id)?.name)).map((r) => r.building_id));

  for (const b of buildings) {
    if (matched) colors.set(b.building_id, matched.has(b.building_id) ? FILTER_HIGHLIGHT_COLOR : DIMMED_COLOR);
    else
      colors.set(
        b.building_id,
        colorForState(normalColorState(b, byB.get(b.building_id) ?? [], companiesById, today)),
      );
  }
  return { colors, matched, candidateColor: matched ? DIMMED_COLOR : UNVERIFIED_COLOR };
}

/** 役割ごとにまとめた関係（詳細ページ・概要カード用） */
export function groupByRole(rels: Relationship[]): Map<Role, Relationship[]> {
  const m = new Map<Role, Relationship[]>();
  for (const r of rels) {
    const arr = m.get(r.role);
    if (arr) arr.push(r);
    else m.set(r.role, [r]);
  }
  return m;
}

/** 出資比率の表示。null は「公開情報では確認できず」。合計や補正は一切しない */
export function formatStake(r: Relationship): string | null {
  if (r.stake_percentage === null) return null;
  return `${r.stake_percentage}%`;
}

export function todayISO(d = new Date()): string {
  const z = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
