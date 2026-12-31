import { useEffect, useState } from "react";
import { REVERSE_GEOCODER_ENABLED, reverseGeocode } from "../domain/address";
import { loadBuildingAddress } from "../data/buildingAddress";

/**
 * 建物の住所。番まで分かる建物（cid で引く）はそれを、分からなければタップ地点の町丁目までの目安を出す。
 * 番まで分かるときは国土地理院へ問い合わせない
 */
export function AddressText({ lng, lat, cid, note = false }: { lng: number; lat: number; cid?: string; note?: boolean }) {
  const [state, setState] = useState<{ key: string; text: string | null; exact: boolean } | null>(null);
  const key = `${cid ?? ""}@${lng.toFixed(5)},${lat.toFixed(5)}`;
  useEffect(() => {
    let alive = true;
    void (async () => {
      const found = cid ? await loadBuildingAddress(cid) : null;
      const text = found ?? (await reverseGeocode(lng, lat));
      if (alive) setState({ key, text, exact: !!found });
    })();
    return () => {
      alive = false;
    };
  }, [key, cid, lng, lat]);
  const link = <> <MapLink lng={lng} lat={lat} /></>;
  if (!state || state.key !== key) return REVERSE_GEOCODER_ENABLED || cid ? <span className="muted">住所を取得中…</span> : <>不明{link}</>;
  if (!state.text) return <>不明{link}</>;
  if (state.exact) return <>{state.text}{link}{note && <span className="muted">（番まで。デジタル庁の住所データから推定）</span>}</>;
  return (
    <>
      {state.text}付近{link}{note && <span className="muted">（目安・国土地理院）</span>}
    </>
  );
}

/** Googleマップでその建物の位置を開く短いリンク（所在地の横に出す） */
export function mapUrl(lng: number, lat: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
}
export function MapLink({ lng, lat }: { lng: number; lat: number }) {
  return (
    <a className="map-link small" href={mapUrl(lng, lat)} target="_blank" rel="noreferrer noopener">
      Googleマップ
    </a>
  );
}
