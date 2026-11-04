/**
 * 未検証の参考情報（Wikidata 由来）の索引と、フィルター判定。
 * 確認済み関係（Relationship）とは別系統で扱い、結果も別集合として返す。
 */
import type { MapMode } from "./logic";
import type { Company, Role } from "./types";

export interface HintItem {
  key: string;
  role: string;
  role_label: string;
  company: string;
  company_wikidata: string;
  valid_from: string | null;
  valid_to: string | null;
  reference_urls: string[];
  flags: string[];
  /** 情報源：wikidata / official_site（公式サイトの物件一覧） */
  source?: "wikidata" | "official_site" | "jawiki" | "osm";
}
export interface HintBuilding {
  building_label: string;
  wikidata_item: string;
  lng: number | null;
  lat: number | null;
  items: HintItem[];
}
export interface HintsFile {
  generated_at: string;
  /** 会社の売上高（百万円、概算・並び順専用） */
  company_revenue_million_jpy?: Record<string, number>;
  /** 不動産業と判定された会社（Wikidata の QID） */
  company_real_estate?: string[];
  buildings: Record<string, HintBuilding>;
}

/** 参考情報の企業ID（確認済み企業の company_id と衝突しないよう接頭辞を付ける） */
export const hintCompanyId = (qid: string) => `wd:${qid}`;
export const isHintCompanyId = (id: string) => id.startsWith("wd:");

export interface HintCompany {
  id: string;
  name: string;
  revenue: number | null;
  is_real_estate: boolean;
  cids: Set<string>;
  byRole: Map<string, Set<string>>;
}

export interface HintIndex {
  byCid: Map<string, HintBuilding>;
  companies: Map<string, HintCompany>;
}

export function buildHintIndex(file: HintsFile | null): HintIndex {
  const byCid = new Map<string, HintBuilding>();
  const companies = new Map<string, HintCompany>();
  if (!file) return { byCid, companies };
  const realEstate = new Set(file.company_real_estate ?? []);
  for (const [cid, b] of Object.entries(file.buildings)) {
    byCid.set(cid, b);
    for (const i of b.items) {
      const id = hintCompanyId(i.company_wikidata);
      let c = companies.get(id);
      if (!c)
        companies.set(id, (c = { id, name: i.company, revenue: file.company_revenue_million_jpy?.[i.company_wikidata] ?? null, is_real_estate: realEstate.has(i.company_wikidata), cids: new Set(), byRole: new Map() }));
      c.cids.add(cid);
      let s = c.byRole.get(i.role);
      if (!s) c.byRole.set(i.role, (s = new Set()));
      s.add(cid);
    }
  }
  return { byCid, companies };
}

/** 過去の関係（終了日が今日より前）は「現在の関係」としては扱わない（施工は除く） */
function current(i: HintItem, today: string) {
  return i.role === "general_contractor" || !i.valid_to || i.valid_to >= today;
}

/** フィルター（企業別・ゼネコン）に該当する参考情報の建物（cid 集合）。通常時は null */
export function hintMatches(index: HintIndex, mode: MapMode, today: string): Set<string> | null {
  if (mode.kind === "normal") return null;
  const out = new Set<string>();
  if (!isHintCompanyId(mode.companyId)) return out;
  const roles: readonly Role[] | null = mode.kind === "gc" ? ["general_contractor"] : mode.roles;
  for (const [cid, b] of index.byCid)
    for (const i of b.items)
      if (hintCompanyId(i.company_wikidata) === mode.companyId && (!roles || roles.includes(i.role as Role)) && current(i, today))
        out.add(cid);
  return out;
}

/** フィルターチップ・検索用に Company 形へ変換（未検証であることを is_unverified で示す） */
export function hintCompaniesAsCompanies(index: HintIndex): (Company & { is_unverified: true; revenue: number | null; is_real_estate: boolean })[] {
  return [...index.companies.values()].map((c) => ({
    company_id: c.id,
    name: c.name,
    aliases: [],
    official_website: null,
    display_color: null,
    company_category: c.byRole.has("general_contractor") ? ["general_contractor"] : [],
    record_status: "published",
    created_at: "",
    updated_at: "",
    is_unverified: true,
    revenue: c.revenue,
    is_real_estate: c.is_real_estate,
  }));
}

/** 参考情報の会社ごとの建物数（全役割）とゼネコン（施工）としての建物数 */
export function hintCounts(index: HintIndex) {
  const all = new Map<string, number>();
  const gc = new Map<string, number>();
  for (const c of index.companies.values()) {
    all.set(c.id, c.cids.size);
    const g = c.byRole.get("general_contractor");
    if (g) gc.set(c.id, g.size);
  }
  return { all, gc };
}

/** ピンに出す会社名（運営 > 施工 > 所有 > 開発の順で1社） */
export function pinLabel(b: HintBuilding): { company: string; role_label: string } | null {
  for (const role of ["operator", "general_contractor", "owner", "developer"]) {
    const i = b.items.find((x) => x.role === role);
    if (i) return { company: i.company, role_label: i.role_label };
  }
  return null;
}
