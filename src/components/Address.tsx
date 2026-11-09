import { useEffect, useState } from "react";
import { REVERSE_GEOCODER_ENABLED, reverseGeocode } from "../domain/address";

/** タップ地点の住所（町丁目までの目安）。取得中・取得できないときの表示も含む */
export function AddressText({ lng, lat }: { lng: number; lat: number }) {
  const [state, setState] = useState<{ key: string; text: string | null } | null>(null);
  const key = `${lng.toFixed(5)},${lat.toFixed(5)}`;
  useEffect(() => {
    let alive = true;
    reverseGeocode(lng, lat).then((text) => alive && setState({ key, text }));
    return () => {
      alive = false;
    };
  }, [key, lng, lat]);
  if (!REVERSE_GEOCODER_ENABLED) return <>不明</>;
  if (!state || state.key !== key) return <span className="muted">住所を取得中…</span>;
  if (!state.text) return <>不明</>;
  return (
    <>
      {state.text}付近<span className="muted">（目安・国土地理院）</span>
    </>
  );
}
