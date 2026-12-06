/**
 * 高い建物（東京23区の30m以上）の階数・完成年・設計者（Wikidata の建物の位置が、地図の建物の内側に1つだけあるもの。位置から推定・未確認）
 * 作り方: scripts/tall/tall-names.ts → data/ingest/osm/tall-info.json → publish.ts が public/data/tall/r/<地域>.json に分ける
 * 2026-12-03 ユーザー指示「高さ30m以上の東京の建物は名前と付属する建物情報が欠けてそう。まずスクリプトで行ける範囲で」
 */
import { useEffect, useState } from "react";
import { hintRegion } from "./hints";

export interface TallInfo {
  floors: number | null;
  year: string | null;
  architect: string | null;
  qid: string;
  name: string;
}
const cache = new Map<string, Promise<Record<string, TallInfo>>>();
function loadRegion(region: string) {
  let p = cache.get(region);
  if (!p) {
    p = fetch(`${import.meta.env.BASE_URL}data/tall/r/${region}.json`)
      .then((r) => (r.ok ? (r.json() as Promise<Record<string, TallInfo>>) : {}))
      .catch(() => ({}));
    cache.set(region, p);
  }
  return p;
}

export function useTallInfo(cid: string | null | undefined, lng: number | null | undefined, lat: number | null | undefined): TallInfo | null {
  const key = cid?.replace(/^osm:/, "") ?? "";
  const region = lng != null && lat != null ? hintRegion(lng, lat) : null;
  const [state, setState] = useState<{ key: string; info: TallInfo | null } | null>(null);
  useEffect(() => {
    if (!key || !region) return;
    let alive = true;
    void loadRegion(region).then((m) => alive && setState({ key, info: m?.[key] ?? null }));
    return () => {
      alive = false;
    };
  }, [key, region]);
  return state && state.key === key ? state.info : null;
}

/** 「42階・2003年・設計 森ビル」のような短い文 */
export function tallInfoText(t: TallInfo): string {
  return [t.floors ? `${t.floors}階` : "", t.year ? `${t.year}年完成・開業` : "", t.architect ? `設計 ${t.architect}` : ""].filter(Boolean).join("・");
}
