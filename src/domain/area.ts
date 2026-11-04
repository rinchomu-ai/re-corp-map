/**
 * 初期エリア（仕様書 §1.2 / 未決事項 #3）
 * 仮定 A-03: 渋谷駅・原宿駅・表参道駅を含む矩形で暫定設定。正式境界は未決。
 * [west, south, east, north]
 */
export const INITIAL_AREA_BBOX: [number, number, number, number] = [139.6935, 35.6545, 139.7165, 35.6725];
export const INITIAL_VIEW = { center: [139.7035, 35.6625] as [number, number], zoom: 15.4, pitch: 55, bearing: -20 };
