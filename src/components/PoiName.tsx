/**
 * 名前のない建物の呼び名（中にある施設の名前から推定）を出す
 * データは地域ごと（0.25度格子）に分けて配信し、必要な地域だけ読む
 */
import { useEffect, useState } from "react";
import { hintRegion } from "../domain/hints";
import { useHintLabel } from "./Hints";
import { NameInline } from "./NameInline";
import { poiLabel, type Poi, type PoiLabel } from "../domain/poiNames";

const cache = new Map<string, Promise<Record<string, Poi[]>>>();
/** 地域（0.25度格子）の「建物ごとの名前」（cid → 中の施設の名前）。地図の色付けでも使う */
export function loadPoiRegion(region: string) {
  let p = cache.get(region);
  if (!p) {
    p = fetch(`${import.meta.env.BASE_URL}data/names/r/${region}.json`)
      .then((r) => {
        if (r.ok) return r.json() as Promise<Record<string, Poi[]>>;
        if (r.status === 404) return {}; // この地域のファイルが無い
        throw new Error(String(r.status));
      })
      .catch(() => {
        cache.delete(region); // 失敗は覚えない（次に使うときにもう一度読む。2027-01-02）
        return {};
      });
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
    loadPoiRegion(region).then((m) => alive && setState({ key, label: poiLabel(m[key]) }));
    return () => {
      alive = false;
    };
  }, [enabled, key, region]);
  return state && state.key === key ? state.label : null;
}

/**
 * 地図タイル（OSM）に名前のない建物でも、調査データ（配信している hints）に建物名があればそれを使う。
 * 例：京橋エドグランは OSM の建物に名前のタグがなく、中の店から「やまやが入る建物」と呼ばれていた
 * 名前は起動時に読む索引から引く（詳細ファイルはサーバー経由でしか読めないため。2026-12-17）
 */
export function useHintName(cid: string | null | undefined, _lng: number | null | undefined, _lat: number | null | undefined, enabled = true): string | null {
  const name = useHintLabel(cid);
  return enabled ? name : null;
}

/** カードなどで使う小さな注記 */
export function PoiNote({ label, cid }: { label: PoiLabel; cid?: string | null }) {
  const note = <PoiNoteText label={label} />;
  return cid ? (
    <>
      {note}
      <NameInline cid={cid} currentLabel={label.label} />
    </>
  ) : (
    note
  );
}

function PoiNoteText({ label }: { label: PoiLabel }) {
  if (label.source) return <span className="muted poi-note">（地図に建物名なし。{label.source}の名前を位置から推定）</span>;
  return <span className="muted poi-note">（建物名は未登録。{label.asName ? "中の施設名から推定" : "入っている施設"}・OSM）</span>;
}
