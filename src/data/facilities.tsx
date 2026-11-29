/**
 * 広い施設（病院・学校・大学／団地・大きなマンション／工場・研究所・官公庁）を1つの施設として扱う（2026-11-30 ユーザー指示）
 * - 表は public/data/facilities.json（scripts/facility-groups.ts で作る）。同じ施設の棟（members）と、役割が違う棟（separate）
 * - 同じ施設の棟は、どれを押しても同じ名前・会社・指摘の修正が出る。地図では施設全体がまとめて選ばれる
 * - 役割が違う棟（駐車場・体育館・寮など）は、形も情報も別のまま、名前だけ施設にそろえる
 */
import { createContext, useContext, useEffect, useMemo, useState } from "react";

export interface FacilityGroup {
  id: string;
  name: string;
  kind: string;
  members: string[];
  separate: string[];
}
export interface Facility extends FacilityGroup {
  /** この棟が役割の違う棟か（名前だけそろえる） */
  isSeparate: boolean;
  /** 情報を分け合う棟（役割の違う棟を除いた棟） */
  core: string[];
}

export const FACILITIES_URL = `${import.meta.env.BASE_URL}data/facilities.json`;
const key = (cid: string) => cid.replace(/^osm:/, "");

/** 表から、棟 → 施設 の引き当てを作る */
export function facilityIndex(groups: FacilityGroup[]): Map<string, Facility> {
  const m = new Map<string, Facility>();
  for (const g of groups) {
    const sep = new Set(g.separate);
    const core = g.members.filter((c) => !sep.has(c));
    for (const c of g.members) m.set(key(c), { ...g, isSeparate: sep.has(c), core });
  }
  return m;
}

/** 役割が違う棟の名前：施設の名前にそろえる（例：東京海洋大学 体育館。棟の名前に施設名がなければ「施設名（棟の名前）」） */
export function facilityDisplayName(f: Facility, own: string | null | undefined): string {
  const o = (own ?? "").trim();
  if (!o || /が入る建物$|^名称未登録/.test(o)) return f.name;
  if (o.normalize("NFKC").startsWith(f.name)) return o;
  return f.isSeparate ? `${f.name}（${o}）` : o;
}

const Ctx = createContext<Map<string, Facility>>(new Map());

export function FacilitiesProvider({ children }: { children: React.ReactNode }) {
  const [map, setMap] = useState<Map<string, Facility>>(new Map());
  useEffect(() => {
    let alive = true;
    fetch(FACILITIES_URL, { priority: "low" } as RequestInit)
      .then((r) => (r.ok ? (r.json() as Promise<{ groups: FacilityGroup[] }>) : null))
      .then((j) => alive && j && setMap(facilityIndex(j.groups)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return <Ctx.Provider value={map}>{children}</Ctx.Provider>;
}

/** その棟の施設（なければ null） */
export function useFacility(cid: string | null | undefined): Facility | null {
  const m = useContext(Ctx);
  return useMemo(() => (cid ? (m.get(key(cid)) ?? null) : null), [m, cid]);
}
