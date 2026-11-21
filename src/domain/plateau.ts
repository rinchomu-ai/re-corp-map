/**
 * PLATEAU（国交省の3D都市モデル）の実測の高さ。OSM 建物（cid）ごとに前もって割り当てたもの
 * 作り方: scripts/tiles/plateau-heights.ts → public/data/plateau/<area>.json
 * 出典: 3D都市モデル（Project PLATEAU）東京都23区（CityGML 2020年度）bldg:measuredHeight（国土交通省）、CC BY 4.0
 *
 * 地域ごとのファイルは、地図にその地域が映ったときだけ読み込む（品川で圧縮後 約0.4MB）
 */
import { useEffect, useState } from "react";

/** 地域（ファイル名）と範囲 [西, 南, 東, 北]。scripts/tiles/plateau-heights.ts の AREAS と同じ値 */
export const PLATEAU_AREAS: { key: string; bbox: [number, number, number, number] }[] = [
  { key: "shinagawa", bbox: [139.692, 35.582, 139.785, 35.641] },
];
export const PLATEAU_ATTRIBUTION = "高さ: PLATEAU（国交省, CC BY 4.0）";

const heights = new Map<string, number>();
const requested = new Map<string, Promise<Map<string, number>>>();
const listeners = new Set<() => void>();

/** 範囲 [西, 南, 東, 北] に重なる地域のうち、まだ読んでいないものを読み込む。読み込めた地域の分（cid → 高さ）を返す */
export function loadMeasuredHeightsIn(view: [number, number, number, number]): Promise<Map<string, number>>[] {
  const out: Promise<Map<string, number>>[] = [];
  for (const a of PLATEAU_AREAS) {
    const [w, s, e, n] = a.bbox;
    if (view[2] < w || view[0] > e || view[3] < s || view[1] > n) continue;
    if (requested.has(a.key)) continue;
    const p = fetch(`${import.meta.env.BASE_URL}data/plateau/${a.key}.json`)
      .then((r) => (r.ok ? r.json() : { heights: {} }))
      .catch(() => ({ heights: {} }))
      .then((f: { heights?: Record<string, number> }) => {
        const m = new Map(Object.entries(f.heights ?? {}));
        for (const [cid, h] of m) heights.set(cid, h);
        listeners.forEach((l) => l());
        return m;
      });
    requested.set(a.key, p);
    out.push(p);
  }
  return out;
}

/** 地図（OSM）にない、PLATEAU の建物（地域ごとのファイル <area>-extra.geojson。properties: id, h） */
export interface ExtraBuildings {
  type: "FeatureCollection";
  features: { type: "Feature"; properties: { id: string; h: number }; geometry: unknown }[];
}
const extraRequested = new Set<string>();
const extraFeatures: ExtraBuildings["features"] = [];

/** 範囲に重なる地域のうち、まだ読んでいないものの「地図にない建物」を読む。読めたら、これまでの分と合わせた全体を返す */
export function loadExtraBuildingsIn(view: [number, number, number, number]): Promise<ExtraBuildings>[] {
  const out: Promise<ExtraBuildings>[] = [];
  for (const a of PLATEAU_AREAS) {
    const [w, s, e, n] = a.bbox;
    if (view[2] < w || view[0] > e || view[3] < s || view[1] > n) continue;
    if (extraRequested.has(a.key)) continue;
    extraRequested.add(a.key);
    out.push(
      fetch(`${import.meta.env.BASE_URL}data/plateau/${a.key}-extra.geojson`)
        .then((r) => (r.ok ? r.json() : { features: [] }))
        .catch(() => ({ features: [] }))
        .then((f: Partial<ExtraBuildings>) => {
          extraFeatures.push(...(f.features ?? []));
          return { type: "FeatureCollection", features: [...extraFeatures] } as ExtraBuildings;
        }),
    );
  }
  return out;
}

export function measuredHeightOf(cid: string | null | undefined): number | null {
  return (cid && heights.get(cid)) || null;
}

/** 建物（cid）の実測の高さ。地域の読み込みが終わったら再描画する */
export function useMeasuredHeight(cid: string | null | undefined): number | null {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return measuredHeightOf(cid);
}
