/**
 * 建物名のブランド → 会社（推定）
 *
 * - 分譲マンションのブランドは「分譲時の開発会社（売主）」。現在の所有者（区分所有者）・管理会社ではない
 * - 賃貸ブランド・ホテル・商業施設は運営会社、会社名を冠したオフィスビルは所有者として扱う
 * - 誤判定を避けるため、原則として名前の先頭に付くブランドだけを使う（「新宿パークタワー」等の取り違え防止）
 * - 確実に分かる対応だけを載せる。迷うもの（短すぎる名前・同名ブランドが複数社にあるもの）は載せない
 */

export interface BrandRule {
  re: RegExp;
  brand: string;
  company: string;
  role: "developer" | "operator" | "owner";
  /** 分譲マンション等：分譲時の開発会社であることを注記する */
  kind: "分譲マンション" | "賃貸マンション" | "オフィス" | "商業施設" | "ホテル" | "物流施設";
  /** 同名の別物件が多いブランドは、所在する範囲（経度・緯度の矩形）でも絞る */
  area?: { w: number; s: number; e: number; n: number }[];
}
// ブランド → 会社の表は data/curated/brands.json（2026-12-06 からこの表だけを使う。画面のブランド一覧・name-brand-hints.mjs も同じ表）
import BRANDS_FILE from "../../data/curated/brands.json";
type Entry = { id: string; name: string; category: BrandRule["kind"]; company: string; role: BrandRule["role"]; pattern: string; flags?: string; inside?: string; area?: string[] };
const FILE = BRANDS_FILE as unknown as { areas: Record<string, [number, number, number, number]>; brands: Entry[] };

export const BRAND_RULES: BrandRule[] = FILE.brands.map((e) => ({
  // inside：見間違えにくいブランドは名前の途中にあっても当てる（「岡本パークホームズ」など）
  re: e.inside ? new RegExp(`(?:${e.pattern})|(?:${e.inside})`, e.flags ?? "") : new RegExp(e.pattern, e.flags ?? ""),
  brand: e.name,
  company: e.company,
  role: e.role,
  kind: e.category,
  area: e.area?.map((a) => FILE.areas[a]).filter(Boolean).map(([w, s, e2, n]) => ({ w, s, e: e2, n })),
}));

export const ROLE_LABEL = { developer: "開発", operator: "運営者", owner: "所有者" } as const;

/** 建物名に合うブランドの規則（最初に合ったもの）。名前は NFKC で正規化して照合 */
export function brandOf(name: string | null | undefined, lng?: number, lat?: number): BrandRule | null {
  if (!name) return null;
  const n = name.normalize("NFKC").trim();
  const inArea = (b: BrandRule) => !b.area || lng === undefined || lat === undefined || b.area.some((a) => lng >= a.w && lng <= a.e && lat >= a.s && lat <= a.n);
  return BRAND_RULES.find((b) => b.re.test(n) && inArea(b)) ?? null;
}

/** 参考情報の注記 */
export function brandNote(b: BrandRule): string {
  const base = `建物名のブランド「${b.brand}」から推定`;
  if (b.kind === "分譲マンション") return `${base}。分譲時の開発会社（売主）で、現在の所有者・管理会社ではない`;
  if (b.role === "owner") return `${base}。売却・共有の可能性あり`;
  return base;
}
