/**
 * 広い施設（病院・学校・大学／団地・大きなマンション／工場・研究所・官公庁）を1つの施設として扱う（2026-11-30 ユーザー指示）
 * - 表は public/data/facility-groups.json（scripts/facility-groups.ts で作る）。同じ施設の棟（members）と、役割が違う棟（separate）
 * - 同じ施設の棟は、どれを押しても同じ名前・会社・指摘の修正が出る。地図では施設全体がまとめて選ばれる
 * - 役割が違う棟（駐車場・体育館・寮など）は、形も情報も別のまま、名前だけ施設にそろえる
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { type PackedFacilities, unpackCids } from "../domain/facilityCodec";
import { versioned } from "./dataVersion";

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

/** 番号を付けないと、公開から最大1時間は古い表が使われ、名前を施設の表だけに持つ棟が「名称未登録」になる（2027-01-03 本番で確認） */
export const FACILITIES_URL = versioned(`${import.meta.env.BASE_URL}data/facility-groups.json`);
const key = (cid: string) => cid.replace(/^osm:/, "");

/**
 * 小さくした表を元の形に戻す。知らない形のときは空（画面を止めない）。
 * 2027-01-03：形を変えたのに同じファイル名のままにして、ブラウザに残っていた古い表で画面が真っ白になった。形を変えるときは FACILITIES_URL のファイル名も変える
 */
export const unpackFacilities = (j: PackedFacilities | null | undefined): FacilityGroup[] =>
  !Array.isArray(j?.packed) || !Array.isArray(j.kinds) ? [] : j.packed.map(([id, name, k, m, s]) => ({ id, name, kind: j.kinds[k], members: unpackCids(m), separate: s ? unpackCids(s) : [] }));

/** 表から、棟 → 施設 の引き当てを作る */
export function facilityIndex(groups: FacilityGroup[]): Map<string, Facility> {
  const m = new Map<string, Facility>();
  for (const g of groups) {
    const sep = new Set(g.separate);
    const core = g.members.filter((c) => !sep.has(c));
    // 棟ごとに作らず、同じ施設の棟は同じものを指す（施設が多くても重くならないように）
    const main: Facility = { ...g, isSeparate: false, core };
    const other: Facility | null = sep.size ? { ...g, isSeparate: true, core } : null;
    for (const c of g.members) m.set(key(c), other && sep.has(c) ? other : main);
  }
  return m;
}

/** 役割が違う棟の名前：施設の名前にそろえる（例：東京海洋大学 体育館。棟の名前に施設名がなければ「施設名（棟の名前）」） */
export function facilityDisplayName(f: Facility, own: string | null | undefined): string {
  const o = (own ?? "").trim();
  if (!o || /が入る建物$|^名称未登録|（敷地内の棟）$/.test(o)) return f.name;
  if (o.normalize("NFKC").startsWith(f.name)) return o;
  // 大学・病院の敷地でまとめた施設（c:…）は、どの棟を押しても施設の名前を先に出す（2027-01-03）
  return f.isSeparate || f.id.startsWith("c:") ? `${f.name}（${o}）` : o;
}

const Ctx = createContext<Map<string, Facility>>(new Map());
const AddCtx = createContext<(g: FacilityGroup) => void>(() => {});

/**
 * 施設名の取り出し（名前の「病院」「大学」「団地」などまで。例：名古屋掖済会病院 入院棟 → 名古屋掖済会病院）
 * 地図の敷地（公園・病院・学校などの敷地）に名前がないとき、中の建物の名前から施設名を決めるのに使う
 */
const FACILITY_WORD = /^(.*?(?:大学校|短期大学|大学|高等専門学校|専門学校|医療センター|病院|義務教育学校|中等教育学校|特別支援学校|支援学校|高等学校|中学校|小学校|幼稚園|保育園|こども園|学校|学園|学院|団地|アパート|住宅|製鉄所|製作所|工場|研究所|研究センター|合同庁舎|庁舎|駐屯地|基地|刑務所|御所|皇居|城|神社|神宮|大社|寺|院|霊園|墓地|公園|動物園|植物園|競馬場|空港))/;
export function facilityBaseName(name: string | null | undefined): string | null {
  const n = (name ?? "").normalize("NFKC").trim();
  if (!n || /が入る建物$|^名称未登録/.test(n)) return null;
  const m = n.match(FACILITY_WORD);
  return m && m[1].length >= 2 ? m[1].replace(/[\s・（(]+$/, "") : null;
}

export function FacilitiesProvider({ children }: { children: React.ReactNode }) {
  const [map, setMap] = useState<Map<string, Facility>>(new Map());
  useEffect(() => {
    let alive = true;
    fetch(FACILITIES_URL, { priority: "low" } as RequestInit)
      .then((r) => (r.ok ? (r.json() as Promise<PackedFacilities>) : null))
      .then((j) => {
        if (!alive || !j) return;
        // 表を組み立てるのは setMap の外で（中で失敗すると画面全体が消えるため）
        const index = facilityIndex(unpackFacilities(j));
        if (index.size) setMap((m) => new Map([...index, ...m]));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  // 地図の敷地（皇居・公園・病院や学校の敷地など）から、その場で見つけた施設を足す。表にある施設の棟はそのまま
  const add = useCallback(
    (g: FacilityGroup) =>
      setMap((m) => {
        const free = g.members.filter((c) => !m.has(key(c)) || m.get(key(c))!.id === g.id);
        if (free.length < 2 || free.every((c) => m.get(key(c))?.id === g.id)) return m;
        const n = new Map(m);
        for (const [k, f] of facilityIndex([{ ...g, members: free }])) n.set(k, f);
        return n;
      }),
    [],
  );
  return (
    <AddCtx.Provider value={add}>
      <Ctx.Provider value={map}>{children}</Ctx.Provider>
    </AddCtx.Provider>
  );
}

/** 地図で見つけた施設（敷地の中の建物）を足す */
export function useAddFacility() {
  return useContext(AddCtx);
}

/** その棟の施設（なければ null） */
export function useFacility(cid: string | null | undefined): Facility | null {
  const m = useContext(Ctx);
  return useMemo(() => (cid ? (m.get(key(cid)) ?? null) : null), [m, cid]);
}

/** 施設としてまとめた棟の鍵（地図の色付け用） */
export function useFacilityKeys(): Set<string> {
  const m = useContext(Ctx);
  return useMemo(() => new Set(m.keys()), [m]);
}
