import { useEffect, useState } from "react";
import { REVERSE_GEOCODER_ENABLED, reverseGeocode } from "../domain/address";

/** タップ地点の住所（町丁目までの目安）。取得中・取得できないときの表示も含む */
export function AddressText({ lng, lat, note = false }: { lng: number; lat: number; note?: boolean }) {
  const [state, setState] = useState<{ key: string; text: string | null } | null>(null);
  const key = `${lng.toFixed(5)},${lat.toFixed(5)}`;
  useEffect(() => {
    let alive = true;
    reverseGeocode(lng, lat).then((text) => alive && setState({ key, text }));
    return () => {
      alive = false;
    };
  }, [key, lng, lat]);
  const link = <> <MapLink lng={lng} lat={lat} /></>;
  if (!REVERSE_GEOCODER_ENABLED) return <>不明{link}</>;
  if (!state || state.key !== key) return <span className="muted">住所を取得中…</span>;
  if (!state.text) return <>不明{link}</>;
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
