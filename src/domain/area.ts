/**
 * 初期エリア（仕様書 §1.2 / 未決事項 #3）
 * 仮定 A-03: 渋谷駅・原宿駅・表参道駅を含む矩形で暫定設定。正式境界は未決。
 * [west, south, east, north]
 */
export const INITIAL_AREA_BBOX: [number, number, number, number] = [139.6935, 35.6545, 139.7165, 35.6725];
/** 起動時の表示：東京駅周辺。現在地の利用が許可されたら現在地周辺へ移る（App.tsx） */
export const INITIAL_VIEW = { center: [139.7671, 35.6812] as [number, number], zoom: 15.4, pitch: 55, bearing: -20 };

/** 日本の範囲（おおよそ）。範囲外の現在地（海外など）では移動しない */
export const JAPAN_BBOX: [number, number, number, number] = [122.9, 24.0, 146.0, 45.6];
export function isInJapan(lng: number, lat: number): boolean {
  const [w, s, e, n] = JAPAN_BBOX;
  return Number.isFinite(lng) && Number.isFinite(lat) && lng >= w && lng <= e && lat >= s && lat <= n;
}
