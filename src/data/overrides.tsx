/**
 * 管理者が反映した修正（Supabase の building_overrides 表）を、サイトの表示に上書きする
 * - 建物名・竣工年・役割ごとの会社（変更・追加・削除）
 * - ページを開いたときに1回だけ全部読む（件数は多くない想定）。読めないときは上書きなし
 */
import { createContext, useContext, useEffect, useState } from "react";
import { supabase } from "../auth/auth";
import type { HintBuilding, HintItem } from "../domain/hints";

export interface OverrideRow {
  id: number;
  building_key: string;
  field: "name" | "completion_year" | "company";
  role: string | null;
  action: "change" | "add" | "remove";
  before: string | null;
  after: string | null;
}
export interface BuildingOverride {
  name?: string;
  completion_year?: string;
  companies: OverrideRow[];
}

/** 役割の表示名（Hints の役割と同じ） */
export const ROLE_OPTIONS: [string, string][] = [
  ["operator", "運営者"],
  ["owner", "所有者"],
  ["developer", "開発・建築主"],
  ["designer", "設計者"],
  ["general_contractor", "施工"],
  ["property_manager", "管理会社"],
  ["other", "設置者"],
];
const roleLabel = (role: string | null) => ROLE_OPTIONS.find(([r]) => r === role)?.[1] ?? role ?? "";

/** 行の一覧を建物ごとにまとめる（あとから反映したものほど優先） */
export function groupOverrides(rows: OverrideRow[]): Map<string, BuildingOverride> {
  const m = new Map<string, BuildingOverride>();
  for (const r of [...rows].sort((a, b) => a.id - b.id)) {
    const key = r.building_key.replace(/^osm:/, "");
    let o = m.get(key);
    if (!o) m.set(key, (o = { companies: [] }));
    if (r.field === "name" && r.after) o.name = r.after;
    else if (r.field === "completion_year" && r.after) o.completion_year = r.after;
    else if (r.field === "company") o.companies.push(r);
  }
  return m;
}

/** 会社の情報に、反映した修正（変更・追加・削除）を重ねる */
export function applyCompanyOverrides(items: HintItem[], ops: OverrideRow[]): HintItem[] {
  let out = [...items];
  for (const op of ops) {
    const same = (i: HintItem) => i.role === op.role && i.company === op.before;
    if (op.action === "remove") out = out.filter((i) => !same(i));
    else if (op.action === "change" && out.some(same)) out = out.map((i) => (same(i) ? { ...i, company: op.after ?? i.company, estimated: false } : i));
    else if (op.after && !out.some((i) => i.role === op.role && i.company === op.after))
      out.push({
        key: `override:${op.id}`,
        role: op.role ?? "other",
        role_label: roleLabel(op.role),
        company: op.after,
        company_wikidata: "",
        valid_from: null,
        valid_to: null,
        reference_urls: [],
        flags: ["利用者の指摘で修正"],
        source: "research",
      });
  }
  return out;
}

export function applyOverrides(b: HintBuilding, o: BuildingOverride): HintBuilding {
  return { ...b, building_label: o.name ?? b.building_label, items: o.companies.length ? applyCompanyOverrides(b.items, o.companies) : b.items };
}

const Ctx = createContext<Map<string, BuildingOverride>>(new Map());

export function OverridesProvider({ children }: { children: React.ReactNode }) {
  const [map, setMap] = useState<Map<string, BuildingOverride>>(new Map());
  useEffect(() => {
    const sb = supabase();
    if (!sb) return;
    let alive = true;
    void sb
      .from("building_overrides")
      .select("id,building_key,field,role,action,before,after")
      .order("id")
      .limit(10000)
      .then(({ data }) => alive && data && setMap(groupOverrides(data as OverrideRow[])));
    return () => {
      alive = false;
    };
  }, []);
  return <Ctx.Provider value={map}>{children}</Ctx.Provider>;
}

/** その建物に反映した修正（なければ null）。cid は "way/123" でも "osm:way/123" でもよい */
export function useBuildingOverride(cid: string | null | undefined): BuildingOverride | null {
  const m = useContext(Ctx);
  return cid ? (m.get(cid.replace(/^osm:/, "")) ?? null) : null;
}
