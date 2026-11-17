/**
 * 現在地の「向いている方向」を決める計算（画面やブラウザに依存しない部分）
 *
 * - 移動中は位置情報の heading（進行方向）を使う
 * - 取れないときはスマホの向き（方位センサー）を使う
 * - どちらも取れなければ null（矢印を出さない）
 * 角度はすべて「北=0、時計回り」の度数
 */

/** 0〜360 未満にそろえる */
export function normalizeDeg(deg: number): number {
  const r = deg % 360;
  return r < 0 ? r + 360 : r;
}

/** 位置情報の heading。止まっている・値がない（null/NaN）ときは null */
export function headingFromCoords(c: { heading: number | null; speed: number | null }): number | null {
  if (c.heading == null || !Number.isFinite(c.heading)) return null;
  // 止まっているときの heading は当てにならない（多くの端末は NaN だが、0 を返す端末もある）
  if (c.speed != null && Number.isFinite(c.speed) && c.speed < 0.5) return null;
  return normalizeDeg(c.heading);
}

export interface OrientationLike {
  alpha: number | null;
  absolute?: boolean;
  /** iOS Safari：磁北からの方位（時計回り） */
  webkitCompassHeading?: number;
}

/**
 * スマホの向き（deviceorientation）から方位を出す。
 * iOS は webkitCompassHeading、Android などは絶対方位（absolute）の alpha（反時計回り）を使う。
 * 絶対方位でない alpha は北が分からないので null。screenAngle は画面の回転（横持ちなど）
 */
export function headingFromOrientation(e: OrientationLike, screenAngle = 0): number | null {
  const ios = e.webkitCompassHeading;
  if (typeof ios === "number" && Number.isFinite(ios) && ios >= 0) return normalizeDeg(ios + screenAngle);
  if (e.absolute && e.alpha != null && Number.isFinite(e.alpha)) return normalizeDeg(360 - e.alpha + screenAngle);
  return null;
}

/** 移動中の heading を、この時間（ミリ秒）だけ優先する。古くなったらスマホの向きに戻す */
export const GPS_HEADING_TTL_MS = 10000;

/** 使う方位を選ぶ：新しい GPS の heading → スマホの向き → なし */
export function pickHeading(
  gps: { deg: number; at: number } | null,
  orientation: number | null,
  now: number,
): number | null {
  if (gps && now - gps.at <= GPS_HEADING_TTL_MS) return gps.deg;
  return orientation;
}

/** 真上から見た地図での矢印の回転（地図が bearing だけ回っている分を引く） */
export function arrowRotation(heading: number, bearing: number): number {
  return normalizeDeg(heading - bearing);
}

/**
 * 画面上の2点（現在地 → その少し先）から、画面での向き（上=0、時計回り）を出す。
 * 地図を傾けたときも、地面に沿った方角が画面でどちらを向くかがそのまま分かる
 */
export function screenAngle(from: { x: number; y: number }, to: { x: number; y: number }): number | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return null;
  return normalizeDeg((Math.atan2(dx, -dy) * 180) / Math.PI);
}

/** 現在地から、方位 heading へ meters だけ進んだ点（短い距離なので平面近似） */
export function offsetLngLat(lng: number, lat: number, heading: number, meters: number): [number, number] {
  const rad = (heading * Math.PI) / 180;
  const dLat = (meters * Math.cos(rad)) / 111320;
  const dLng = (meters * Math.sin(rad)) / (111320 * Math.cos((lat * Math.PI) / 180));
  return [lng + dLng, lat + dLat];
}
