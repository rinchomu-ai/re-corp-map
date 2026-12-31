/**
 * PLATEAU（国交省の3D都市モデル）の実測の高さ。OSM 建物（cid）ごとに前もって割り当てたもの
 * 作り方: scripts/tiles/plateau-heights.ts → public/data/plateau/<area>.json
 * 出典: 3D都市モデル（Project PLATEAU）bldg:measuredHeight（国土交通省）、CC BY 4.0。東京23区は CityGML 2020年度、大阪市は 2022年度（scripts/tiles/plateau-citygml.ts）
 *
 * 地域（マス）ごとのファイルは、地図にそのマスが映ったときだけ読み込む（2026-12-03 から23区全体）
 */
import { useEffect, useState } from "react";
import { versioned } from "../data/dataVersion";

/**
 * 地域（ファイル名）と範囲 [西, 南, 東, 北]。
 * 2026-12-03 から 23区全体を格子のマスに分けた（scripts/tiles/plateau-heights.ts）。マスの一覧は data/plateau/index.json から読む。
 * 一覧が読めないときだけ、以前の品川の範囲を使う
 */
export const PLATEAU_AREAS: { key: string; bbox: [number, number, number, number] }[] = [
  { key: "shinagawa", bbox: [139.692, 35.582, 139.785, 35.641] },
];
export const PLATEAU_ATTRIBUTION = "高さ: PLATEAU（国交省, CC BY 4.0）・兵庫県と産総研の標高データ・長崎県の点群（CC BY 4.0）を加工";

/** by：PLATEAU 以外の測量（県の航空レーザー測量から計算した高さ）の地域に付く出どころの短い名前（scripts/tiles/dsm-publish.ts。2026-12-30） */
type AreaRef = { key: string; bbox: [number, number, number, number]; by?: string };
let areaList: Promise<AreaRef[]> | null = null;
function areasReady(): Promise<AreaRef[]> {
  areaList ??= fetch(versioned(`${import.meta.env.BASE_URL}data/plateau/index.json`)) // 公開の直後も古い一覧を使わない（2026-12-30）
   
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((f: { areas?: AreaRef[] } | null) => (Array.isArray(f?.areas) && f!.areas.length ? f!.areas : PLATEAU_AREAS));
  return areaList;
}
const overlaps = (a: AreaRef, view: [number, number, number, number]) => !(view[2] < a.bbox[0] || view[0] > a.bbox[2] || view[3] < a.bbox[1] || view[1] > a.bbox[3]);

/**
 * 階数と矛盾する実測は使わない建物（public/data/heights/fix.json。scripts/heights/height-conflicts.ts。2026-12-09）。
 * 使わないと、地図もカードも OSM の高さ→階数×3.3m の順に戻る。指摘で直した高さ・階数（overrides）は別に常に優先される
 */
let fixSet: Promise<Set<string>> | null = null;
function fixesReady(): Promise<Set<string>> {
  fixSet ??= fetch(`${import.meta.env.BASE_URL}data/heights/fix.json`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((f: { cids?: string[] } | null) => new Set(Array.isArray(f?.cids) ? f!.cids : []));
  return fixSet;
}

const heights = new Map<string, number>();
/** PLATEAU 以外の測量から計算した高さの出どころ（cid → 短い名前） */
const surveyBy = new Map<string, string>();
const floors = new Map<string, [number, number]>();
const years = new Map<string, number>();
const requested = new Set<string>();
const listeners = new Set<() => void>();

/** 1つの地域のファイルを読み、高さ・階数・建築年を覚える。使える高さ（cid → 高さ）を返す */
async function readArea(key: string, by?: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const [skip, f] = await Promise.all([
    fixesReady(),
    fetch(`${import.meta.env.BASE_URL}data/plateau/${key}.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null) as Promise<{ heights?: Record<string, number>; floors?: Record<string, [number, number]>; years?: Record<string, number> } | null>,
  ]);
  // 階数・地下階・建築年（PLATEAU の属性。scripts/tiles/plateau-attrs-merge.ts。2026-12-17）
  for (const [cid, v] of Object.entries(f?.floors ?? {})) floors.set(cid, v);
  for (const [cid, y] of Object.entries(f?.years ?? {})) years.set(cid, y);
  for (const [cid, h] of Object.entries(f?.heights ?? {})) {
    if (!(h > 0 && h < 700)) continue; // 壊れた値（1e+298 など）は使わない（2026-12-03）
    if (skip.has(cid)) continue; // 階数と矛盾する実測は使わない（2026-12-09）
    if (by && heights.has(cid) && !surveyBy.has(cid)) continue; // PLATEAU の実測を優先する
    if (by) surveyBy.set(cid, by);
    else surveyBy.delete(cid);
    heights.set(cid, h);
    out.set(cid, h);
  }
  return out;
}

/** 詳細ページが先に読んだ地域。地図がその地域を映したときに、読み直さずに渡す（渡したら捨てる） */
const readAhead = new Map<string, Promise<Map<string, number>>>();

/**
 * 1点を含む地域の実測の高さを読む（詳細ページをリンクで直接開いたとき用。2026-12-23）。
 * 地図の「読んだ」印（requested）は付けない。付けると、あとで地図がその場所を映しても立体に高さが入らなくなるため
 */
export async function loadMeasuredHeightAt(lng: number, lat: number): Promise<void> {
  const todo = (await areasReady()).filter((a) => overlaps(a, [lng, lat, lng, lat]) && !requested.has(a.key) && !readAhead.has(a.key));
  if (!todo.length) return;
  await Promise.all(
    todo.map((a) => {
      const p = readArea(a.key, a.by);
      readAhead.set(a.key, p);
      return p;
    }),
  );
  listeners.forEach((l) => l());
}

/** 範囲 [西, 南, 東, 北] に重なる地域のうち、まだ読んでいないものを読み込む。読み込めた分（cid → 高さ）を返す */
export function loadMeasuredHeightsIn(view: [number, number, number, number]): Promise<Map<string, number>>[] {
  return [
    areasReady().then(async (areas) => {
      const todo = areas.filter((a) => overlaps(a, view) && !requested.has(a.key));
      todo.forEach((a) => requested.add(a.key));
      const out = new Map<string, number>();
      await Promise.all(
        todo.map(async (a) => {
          const got = await (readAhead.get(a.key) ?? readArea(a.key, a.by));
          readAhead.delete(a.key);
          for (const [cid, h] of got) out.set(cid, h);
        }),
      );
      if (todo.length) listeners.forEach((l) => l());
      return out;
    }),
  ];
}

/** 地図（OSM）にない、PLATEAU の建物（地域ごとのファイル <area>-extra.geojson。properties: id, h） */
export interface ExtraBuildings {
  type: "FeatureCollection";
  features: { type: "Feature"; properties: { id: string; h: number }; geometry: unknown }[];
}
const extraRequested = new Set<string>();
/** 読んだ地区ごとの建物。iPhone の Safari はメモリが小さいので、離れた古い地区は捨てて（また近づいたら読み直す）、積みっぱなしにしない */
const extraByArea = new Map<string, { area: { key: string }; features: ExtraBuildings["features"] }>();
const EXTRA_AREA_CAP = typeof navigator !== "undefined" && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) ? 5 : Infinity;

/** 高さが測れていない形（岐阜市の 9999 m）は、天まで届く柱になるので描かない（2026-12-31） */
export const usableExtras = <T extends { properties?: unknown }>(fs: T[]): T[] =>
  fs.filter((f) => ((h) => h > 0 && h < 700)(Number((f.properties as { h?: unknown } | null)?.h)));

/** 範囲に重なる地域のうち、まだ読んでいないものの「地図にない建物」を読む。読めたら、これまでの分と合わせた全体を返す */
export function loadExtraBuildingsIn(view: [number, number, number, number]): Promise<ExtraBuildings | null>[] {
  return [
    areasReady().then(async (areas) => {
      const todo = areas.filter((a) => !a.by && overlaps(a, view) && !extraRequested.has(a.key));
      todo.forEach((a) => extraRequested.add(a.key));
      await Promise.all(
        todo.map((a) =>
          fetch(`${import.meta.env.BASE_URL}data/plateau/${a.key}-extra.geojson`, { priority: "low" } as RequestInit)
            .then((r) => (r.ok ? r.json() : { features: [] }))
            .catch(() => ({ features: [] }))
            .then((f: Partial<ExtraBuildings>) => {
              extraByArea.set(a.key, { area: a, features: usableExtras(f.features ?? []) });
            }),
        ),
      );
      if (!todo.length) return null; // 新しい地区がなければ何も返さない（呼び側が毎回 setData すると、全地区の再タイル化で動かすたびに重い）
      // 上限を超えたら、いま映っている地区以外の古いものから捨てる
      for (const [k, v] of extraByArea) {
        if (extraByArea.size <= EXTRA_AREA_CAP) break;
        if (overlaps(v.area as never, view)) continue;
        extraByArea.delete(k);
        extraRequested.delete(k);
      }
      return { type: "FeatureCollection", features: [...extraByArea.values()].flatMap((v) => v.features) } as ExtraBuildings;
    }),
  ];
}

/** cid は "way/123" でも "osm:way/123"（独自データの建物候補）でもよい（2026-12-06：候補の書き方だと引けていなかった） */
export function measuredHeightOf(cid: string | null | undefined): number | null {
  return (cid && heights.get(cid.replace(/^osm:/, ""))) || null;
}

/** 高さが PLATEAU 以外の測量から計算したものなら、その出どころ（例：兵庫県の航空測量）。PLATEAU・高さなしは null */
export function heightSurveyOf(cid: string | null | undefined): string | null {
  return (cid && surveyBy.get(cid.replace(/^osm:/, ""))) || null;
}

/** PLATEAU の地上階・地下階・建築年（ないものは null）。useMeasuredHeight と同じく、地域の読み込みで再描画される */
export function plateauAttrsOf(cid: string | null | undefined): { above: number | null; below: number | null; year: number | null } | null {
  if (!cid) return null;
  const k = cid.replace(/^osm:/, "");
  const f = floors.get(k), y = years.get(k);
  if (!f && !y) return null;
  return { above: f?.[0] || null, below: f?.[1] || null, year: y ?? null };
}

/** 建物（cid）の実測の高さ。地域の読み込みが終わったら再描画する。at を渡すと、地図に映っていない場所でもその地域を読む（詳細ページ用） */
export function useMeasuredHeight(cid: string | null | undefined, at?: { lng: number; lat: number } | null): number | null {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  const lng = at?.lng, lat = at?.lat;
  useEffect(() => {
    if (lng !== undefined && lat !== undefined) void loadMeasuredHeightAt(lng, lat);
  }, [lng, lat]);
  return measuredHeightOf(cid);
}
