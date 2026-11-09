/**
 * タップした地点の住所（目安）を国土地理院の逆ジオコーダで引く
 *
 * - 返るのは「市区町村コード」と「町丁目」まで（番地は分からない）。市区町村名は public/data/muni.json で引く
 * - 外部送信あり：タップした地点の緯度経度を国土地理院へ送る。VITE_ENABLE_GSI_REVERSE_GEOCODER=false で止められる
 * - 同じ地点（小数5桁で丸め）は再取得しない
 * 出典: 国土地理院（https://mreversegeocoder.gsi.go.jp/ 、市区町村コード表 https://maps.gsi.go.jp/js/muni.js）
 */

export const REVERSE_GEOCODER_ENABLED = import.meta.env?.VITE_ENABLE_GSI_REVERSE_GEOCODER !== "false";

export interface GsiReverseResult {
  muniCd?: string;
  lv01Nm?: string;
}

/** 市区町村コード（先頭の0の有無は問わない）と町丁目から「都道府県＋市区町村＋町丁目」を作る。分からなければ null */
export function formatAddress(muni: Record<string, string>, r: GsiReverseResult | null | undefined): string | null {
  if (!r?.muniCd) return null;
  const city = muni[String(Number(r.muniCd))];
  if (!city) return null;
  const town = (r.lv01Nm ?? "").trim();
  return town && town !== "－" && town !== "-" ? city + town : city;
}

let muniPromise: Promise<Record<string, string>> | null = null;
const cache = new Map<string, Promise<string | null>>();

function loadMuni(): Promise<Record<string, string>> {
  muniPromise ??= fetch(`${import.meta.env.BASE_URL}data/muni.json`)
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  return muniPromise;
}

/** 地点の住所（町丁目まで）。無効化・失敗時は null */
export function reverseGeocode(lng: number, lat: number): Promise<string | null> {
  if (!REVERSE_GEOCODER_ENABLED) return Promise.resolve(null);
  const key = `${lng.toFixed(5)},${lat.toFixed(5)}`;
  let p = cache.get(key);
  if (!p) {
    p = Promise.all([
      loadMuni(),
      fetch(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]).then(([muni, j]) => formatAddress(muni, j?.results));
    p.then((v) => v === null && cache.delete(key)); // 失敗はキャッシュしない
    cache.set(key, p);
  }
  return p;
}

/** ポリゴンの代表点（外周の頂点の平均） */
export function ringCenter(geometry: { type: string; coordinates: unknown }): [number, number] | null {
  const ring = (geometry.type === "Polygon" ? (geometry.coordinates as number[][][])[0] : (geometry.coordinates as number[][][][])[0]?.[0]) ?? [];
  if (!ring.length) return null;
  const pts = ring.length > 1 && ring[0][0] === ring.at(-1)![0] && ring[0][1] === ring.at(-1)![1] ? ring.slice(0, -1) : ring;
  return [pts.reduce((s, q) => s + q[0], 0) / pts.length, pts.reduce((s, q) => s + q[1], 0) / pts.length];
}
