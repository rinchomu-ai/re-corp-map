/** 地図に見えている範囲の周り（会社の色・会社名を付ける範囲）。[西, 南, 東, 北]。2026-12-22 */
export type Box = [number, number, number, number];
/** 見えている範囲より、これだけ（度。約6〜8km）広く付けておく。少し動かしただけでは付け直さないため */
export const NEAR_MARGIN = 0.07;
export const growBox = (v: Box): Box => [v[0] - NEAR_MARGIN, v[1] - NEAR_MARGIN, v[2] + NEAR_MARGIN, v[3] + NEAR_MARGIN];
/** 引いた地図や地平線まで見える傾きでは範囲が広がりすぎるので、中心の周り（約40km）までにする。建物はズーム13以上でしか出ないので、これで足りる */
export const limitView = (v: Box, c: { lng: number; lat: number }): Box => [Math.max(v[0], c.lng - 0.4), Math.max(v[1], c.lat - 0.3), Math.min(v[2], c.lng + 0.4), Math.min(v[3], c.lat + 0.3)];
/** 見えている範囲が、付けてある範囲に収まっているか */
export const covers = (b: Box, v: Box) => v[0] >= b[0] && v[1] >= b[1] && v[2] <= b[2] && v[3] <= b[3];
/** 建物が範囲の中か（位置の分からない建物は、これまでどおり付ける） */
export const inBox = (b: Box, p: { lng: number | null; lat: number | null }) => p.lng === null || p.lat === null || (p.lng >= b[0] && p.lng <= b[2] && p.lat >= b[1] && p.lat <= b[3]);
