/**
 * 絞り込み中（特定の1社・1つの REIT）に、地図で強調される建物の一覧。
 * 判定は地図の強調と同じ（確認済み：companyFilterRelMatches、参考情報：hintItemMatches）。
 * 確認済みと未検証の参考情報は混ぜず、行ごとに verified で区別する。
 */
import { companyFilterRelMatches, type MapMode } from "./logic";
import { hintItemMatches, type HintIndex } from "./hints";
import { ROLE_LABELS, type Building, type Relationship, type Role } from "./types";

export interface MatchRow {
  /** "b:{building_id}"（確認済み）/ "h:{cid}"（参考情報） */
  key: string;
  /** false = 未検証の参考情報による該当 */
  verified: boolean;
  /** 一覧に出す名前（建物名 → 住所 → 「名称未登録の建物」） */
  label: string;
  /** その会社の役割（所有・運営・施工など。重複なし） */
  roles: string[];
  /** 位置（不明なら null） */
  lng: number | null;
  lat: number | null;
  /** 地図の中心からの距離（km）。位置不明なら null */
  distanceKm: number | null;
  /** 確認済みの建物 */
  buildingId?: string;
  /** 地図上の建物（タップで選択できる）。確認済みで形状がないときは undefined */
  fid?: number;
  /** 参考情報の建物（"way/123" など） */
  cid?: string;
}

export const UNNAMED_BUILDING = "名称未登録の建物";

/** 2点間の距離（km、球面の近似） */
export function distanceKm(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatDistance(km: number | null): string {
  if (km === null) return "位置不明";
  if (km < 1) return `約${Math.max(10, Math.round((km * 1000) / 10) * 10)}m`;
  return `約${km < 10 ? km.toFixed(1) : Math.round(km)}km`;
}

export interface MatchListInput {
  mode: MapMode;
  buildingById: Map<string, Building>;
  relationships: Relationship[];
  fidsByBuilding: Map<string, number[]>;
  /** fid の中心（地図で移動する先） */
  positionOfFid: (fid: number) => [number, number] | null;
  /** 参考情報（未検証）。表示しない設定のときは null */
  hints: HintIndex | null;
  today: string;
  /** 並べる基準（地図の中心）。null なら名前順 */
  center?: { lng: number; lat: number } | null;
}

/** 一覧を出す絞り込みか（特定の1社・1つの REIT・1つのゼネコンを選んだとき） */
export function isListMode(mode: MapMode): mode is Extract<MapMode, { kind: "company" | "gc" }> {
  return mode.kind === "company" || mode.kind === "gc";
}

/** 強調される建物の一覧（地図の中心から近い順。位置不明は最後） */
export function matchRows(p: MatchListInput): MatchRow[] {
  if (!isListMode(p.mode)) return [];
  const { companyId } = p.mode;
  // ゼネコン絞り込みは施工だけ（地図の generalContractorBuildings・hintMatches と同じ）
  const roles: readonly Role[] | null = p.mode.kind === "gc" ? ["general_contractor"] : p.mode.roles;
  const rows: MatchRow[] = [];

  const verified = new Map<string, Set<string>>();
  for (const r of p.relationships) {
    if (!companyFilterRelMatches(r, companyId, p.today, roles)) continue;
    let s = verified.get(r.building_id);
    if (!s) verified.set(r.building_id, (s = new Set()));
    s.add(ROLE_LABELS[r.role] ?? r.role);
  }
  for (const [bid, roleSet] of verified) {
    const b = p.buildingById.get(bid);
    const fid = p.fidsByBuilding.get(bid)?.[0];
    const pos = fid !== undefined ? p.positionOfFid(fid) : null;
    const lng = pos?.[0] ?? (Number.isFinite(b?.longitude) ? b!.longitude : null);
    const lat = pos?.[1] ?? (Number.isFinite(b?.latitude) ? b!.latitude : null);
    rows.push({
      key: `b:${bid}`,
      verified: true,
      label: b?.name?.trim() || b?.address?.trim() || UNNAMED_BUILDING,
      roles: [...roleSet],
      lng,
      lat,
      distanceKm: null,
      buildingId: bid,
      fid,
    });
  }

  if (p.hints)
    for (const [cid, b] of p.hints.byCid) {
      const items = b.items.filter((i) => hintItemMatches(i, companyId, roles, p.today));
      if (!items.length) continue;
      rows.push({
        key: `h:${cid}`,
        verified: false,
        label: b.building_label?.trim() || UNNAMED_BUILDING,
        roles: [...new Set(items.map((i) => i.role_label || ROLE_LABELS[i.role as keyof typeof ROLE_LABELS] || i.role))],
        lng: b.lng,
        lat: b.lat,
        distanceKm: null,
        cid,
      });
    }

  return sortRows(rows, p.center ?? null);
}

/** 地図の中心から近い順（位置不明は最後、同じ距離・中心不明なら名前順）。距離を入れ直した新しい配列を返す */
export function sortRows(rows: MatchRow[], center: { lng: number; lat: number } | null): MatchRow[] {
  const located = (r: MatchRow) => r.lng !== null && r.lat !== null;
  return rows
    .map((r) => ({ ...r, distanceKm: center && located(r) ? distanceKm(center, { lng: r.lng!, lat: r.lat! }) : null }))
    .sort(
      (a, b) =>
        Number(located(b)) - Number(located(a)) ||
        (a.distanceKm ?? 0) - (b.distanceKm ?? 0) ||
        a.label.localeCompare(b.label, "ja"),
    );
}
