/**
 * 企業フィルターの役割ボタン（画面用のまとめ方）。
 * データ上の役割（Role）は細かいまま保持し、画面では4つにまとめて、データがあるものだけ出す。
 * 「その他」はボタンに出さない（役割を絞らない＝全役割のときだけ含まれる）。
 */
import type { Role } from "./types";

export interface RoleGroup {
  id: "build" | "design" | "operate" | "own" | "invest";
  label: string;
  roles: Role[];
}

export const ROLE_GROUPS: RoleGroup[] = [
  { id: "build", label: "施工", roles: ["general_contractor"] },
  { id: "design", label: "設計", roles: ["designer"] },
  { id: "operate", label: "運営", roles: ["operator", "property_manager"] },
  { id: "own", label: "所有・開発", roles: ["owner", "developer"] },
  { id: "invest", label: "投資", roles: ["investor"] },
];

/** その会社にデータがある役割グループ */
export function availableGroups(companyRoles: Set<string> | undefined): RoleGroup[] {
  if (!companyRoles) return [];
  return ROLE_GROUPS.filter((g) => g.roles.some((r) => companyRoles.has(r)));
}

/** roles=null（全役割）か、そのグループの役割がすべて含まれていれば ON */
export function isGroupOn(g: RoleGroup, roles: readonly Role[] | null): boolean {
  return !roles || g.roles.every((r) => roles.includes(r));
}

/**
 * グループの ON/OFF を切り替えた後の roles。
 * 表示中のグループがすべて ON になったら null（全役割＝絞り込みなし）に戻す。
 */
export function toggleGroup(g: RoleGroup, roles: readonly Role[] | null, shown: RoleGroup[]): Role[] | null {
  const onGroups = new Set(shown.filter((x) => isGroupOn(x, roles)).map((x) => x.id));
  if (onGroups.has(g.id)) onGroups.delete(g.id);
  else onGroups.add(g.id);
  if (onGroups.size === shown.length) return null;
  return shown.filter((x) => onGroups.has(x.id)).flatMap((x) => x.roles);
}

/**
 * ゼネコンとして扱うか：施工として関わる建物数が、それ以外の役割の建物数以上なら「ゼネコン」の列に入れる。
 * 例：清水建設（施工84・所有1）→ ゼネコン、三井不動産（所有19・運営1）→ 不動産会社
 */
export function isGeneralContractorCompany(gcBuildings: number, otherBuildings: number): boolean {
  return gcBuildings > 0 && gcBuildings >= otherBuildings;
}
