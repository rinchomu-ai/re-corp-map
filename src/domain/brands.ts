/**
 * マンション・オフィスビルのブランドの一覧（2026-12-03 ユーザー指示「REIT一覧みたいな感じでマンションブランドごとの運営、建物数等の一覧タブと、オフィスビルブランド一覧タブ」）
 *
 * - ブランドの決まり（名前の頭の言葉 → 会社）は data/curated/brands.json（scripts/lib/brands.ts・scripts/focus/name-brand-hints.mjs も同じ表を読む。2026-12-06）。
 *   名前の先頭に付くブランドだけを使う（「新宿パークタワー」の取り違えなどを防ぐ）
 * - 「地図の建物」は、地図で会社の情報が出ている建物（参考情報の索引）のうち、建物名がブランドに合う数。全国の実数ではない
 * - 公式の実績・始まった年・管理会社などは data/curated/brand-profiles.json（公式サイト・IR・まとめ記事を調べた内容。出典つき）
 * - 分譲マンションの会社は「分譲時の開発会社（売主）」。今の所有者・管理会社ではない
 */
import { areaOf } from "./reitPortfolio";

export type BrandKind = "mansion" | "office";
export interface Brand {
  id: string;
  /** 分ける前にまとめていた行の id（公式の実績などの表 brand-profiles.json はこの id で引く） */
  family?: string;
  name: string;
  kind: BrandKind;
  /** 分譲・賃貸（マンション）、オフィス */
  type: "分譲" | "賃貸" | "オフィス";
  company: string;
  /** 会社のかかわり方 */
  role: "開発・分譲" | "運営" | "所有・運営";
  /** 建物名に合う決まり（NFKC にした名前で照合） */
  re: RegExp;
  /** 同名の別物件が多いものは範囲で絞る [西, 南, 東, 北] */
  area?: [number, number, number, number][];
}

import BRANDS_FILE from "../../data/curated/brands.json";

/** data/curated/brands.json の1行（ブランド → 会社の表。2026-12-06 からこの表だけを使う） */
export interface BrandEntry {
  id: string;
  /** 同じ会社の別ブランドを1行ずつに分けたときの、元の行の id（2026-12-06） */
  family?: string;
  name: string;
  category: "分譲マンション" | "賃貸マンション" | "オフィス" | "商業施設" | "ホテル" | "物流施設";
  company: string;
  role: "developer" | "operator" | "owner";
  pattern: string;
  flags?: string;
  /** 見間違えにくいブランドは、名前の途中にあっても当てる（地名が先に来る名前のため） */
  inside?: string;
  area?: string[];
  source?: string;
  note?: string;
}
export interface BrandsFile {
  areas: Record<string, [number, number, number, number]>;
  brands: BrandEntry[];
}

/** 表の行を、一覧タブで使う形にする（マンション・オフィスだけ） */
export function brandsFromFile(f: BrandsFile): Brand[] {
  const out: Brand[] = [];
  for (const e of f.brands) {
    const kind: BrandKind | null = /マンション/.test(e.category) ? "mansion" : e.category === "オフィス" ? "office" : null;
    if (!kind) continue;
    const type = e.category === "分譲マンション" ? "分譲" : e.category === "賃貸マンション" ? "賃貸" : "オフィス";
    out.push({
      id: e.id,
      family: e.family,
      name: e.name,
      kind,
      type,
      company: e.company,
      role: type === "分譲" ? "開発・分譲" : type === "賃貸" ? "運営" : "所有・運営",
      re: e.inside ? new RegExp(`(?:${e.pattern})|(?:${e.inside})`, e.flags ?? "") : new RegExp(e.pattern, e.flags ?? ""),
      area: e.area?.map((a) => f.areas[a]).filter(Boolean),
    });
  }
  return out;
}

export const BRANDS: Brand[] = brandsFromFile(BRANDS_FILE as unknown as BrandsFile);

export interface BrandProfile {
  launched?: string;
  official_url?: string;
  official_count?: string;
  grades?: string[];
  management?: string;
  facts?: string[];
  sources?: string[];
}
export interface BrandProfilesFile {
  note?: string;
  brands: Record<string, BrandProfile>;
}

/** 建物名に合うブランド（最初に合ったもの） */
export function brandOfName(kind: BrandKind, name: string | null | undefined, lng?: number | null, lat?: number | null): Brand | null {
  if (!name) return null;
  const n = name.normalize("NFKC").trim();
  const inArea = (b: Brand) => !b.area || lng == null || lat == null || b.area.some(([w, s, e, nn]) => lng >= w && lng <= e && lat >= s && lat <= nn);
  return BRANDS.find((b) => b.kind === kind && b.re.test(n) && inArea(b)) ?? null;
}

export interface BrandRow {
  brand: Brand;
  /** 地図で会社の情報が出ている建物のうち、名前がブランドに合う数 */
  buildings: number;
  /** 多い地域（上位3つ） */
  areas: [string, number][];
  /** 例の建物名（3つまで） */
  examples: string[];
  profile: BrandProfile | null;
}

/** 一覧の行（テストしやすいよう画面から切り離す）。地図の建物の多い順 */
export function brandRows(kind: BrandKind, buildings: Iterable<{ name: string; lng: number | null; lat: number | null }>, profiles: BrandProfilesFile | null): BrandRow[] {
  const rows = new Map<string, BrandRow & { areaCount: Map<string, number> }>();
  for (const b of BRANDS) if (b.kind === kind) rows.set(b.id, { brand: b, buildings: 0, areas: [], examples: [], profile: profiles?.brands[b.family ?? b.id] ?? null, areaCount: new Map() });
  for (const x of buildings) {
    const b = brandOfName(kind, x.name, x.lng, x.lat);
    if (!b) continue;
    const row = rows.get(b.id)!;
    row.buildings++;
    if (row.examples.length < 3) row.examples.push(x.name.normalize("NFKC"));
    const a = areaOf(x.lng, x.lat);
    if (a) row.areaCount.set(a, (row.areaCount.get(a) ?? 0) + 1);
  }
  return [...rows.values()]
    .map(({ areaCount, ...row }) => ({ ...row, areas: [...areaCount].sort((a, b) => b[1] - a[1]).slice(0, 3) }))
    .sort((a, b) => b.buildings - a.buildings || a.brand.name.localeCompare(b.brand.name, "ja"));
}
