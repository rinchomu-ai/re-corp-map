/**
 * 名前のない建物の呼び名（中にある施設の名前から推定）を出す
 * データは地域ごと（0.25度格子）に分けて配信し、必要な地域だけ読む
 */
import { useEffect, useState } from "react";
import { hintRegion } from "../domain/hints";
import { poiLabel, type Poi, type PoiLabel } from "../domain/poiNames";

const cache = new Map<string, Promise<Record<string, Poi[]>>>();
function loadRegion(region: string) {
  let p = cache.get(region);
  if (!p) {
    p = fetch(`${import.meta.env.BASE_URL}data/names/r/${region}.json`)
      .then((r) => (r.ok ? (r.json() as Promise<Record<string, Poi[]>>) : {}))
      .catch(() => ({}));
    cache.set(region, p);
  }
  return p;
}

/** cid（"way/123" や "osm:way/123"）と、その付近の位置から呼び名を引く。名前のある建物では使わない */
export function usePoiLabel(cid: string | null | undefined, lng: number | null | undefined, lat: number | null | undefined, enabled = true): PoiLabel | null {
  const key = cid?.replace(/^osm:/, "") ?? "";
  const region = lng != null && lat != null ? hintRegion(lng, lat) : null;
  const [state, setState] = useState<{ key: string; label: PoiLabel | null } | null>(null);
  useEffect(() => {
    if (!enabled || !key || !region) return;
    let alive = true;
    loadRegion(region).then((m) => alive && setState({ key, label: poiLabel(m[key]) }));
    return () => {
      alive = false;
    };
  }, [enabled, key, region]);
  return state && state.key === key ? state.label : null;
}

/** カードなどで使う小さな注記 */
export function PoiNote({ label }: { label: PoiLabel }) {
  return <span className="muted poi-note">（建物名は未登録。{label.asName ? "中の施設名から推定" : "入っている施設"}・OSM）</span>;
}
