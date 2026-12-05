/**
 * 押した地点で「いちばん手前に見えている建物」を選ぶ（2026-12-06）
 *
 * 以前は 独自データの建物 > PLATEAU だけの建物 > 全国の建物 の順に決め打ちで選んでいたため、
 * 手前の高いビルを押しても、裏や足元に隠れた PLATEAU だけの低い建物が選ばれ、カードの高さが見た目とずれていた。
 * ここでは、カメラから押した点へ伸ばした線が、どの建物の立体に最初に（いちばん高い所で）入るかで選ぶ。
 * 高さは地図の立体と同じ決め方（MapView の NATIONAL_HEIGHT・LOCAL_HEIGHT）で求める。
 */
import { MercatorCoordinate, type Map as MLMap } from "maplibre-gl";
import { DEFAULT_RENDER_HEIGHT_M } from "../components/info";

type Props = Record<string, unknown>;
type State = Record<string, unknown>;
export type Geometry = { type: string; coordinates?: unknown };
export interface Hit {
  layer: { id: string };
  id?: string | number;
  properties: Props;
  state?: State | object;
  geometry: Geometry;
}
export type Kind = "local" | "extra" | "national";

const pos = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** 地図の立体の高さ（m）と下端（m）。MapView の式と同じ順 */
export function drawnBox(kind: Kind, p: Props, s: State = {}): { base: number; top: number } {
  if (kind === "extra") return { base: 0, top: pos(p.h) ?? DEFAULT_RENDER_HEIGHT_M };
  const fixed = pos(s.oh) ?? pos(s.ph);
  if (kind === "local") {
    const top = fixed ?? (p.render_height_basis === "source_height" ? null : pos(s.ol)) ?? pos(p.render_height) ?? DEFAULT_RENDER_HEIGHT_M;
    return { base: fixed ? 0 : Math.min(pos(p.render_min_height) ?? 0, top), top };
  }
  const levels = pos(p.levels);
  const top = fixed ?? pos(p.height) ?? pos(s.ol) ?? pos(s.th) ?? (levels ? levels * 3.3 : null) ?? pos(s.tl) ?? DEFAULT_RENDER_HEIGHT_M;
  return { base: fixed ? 0 : Math.min(pos(p.min_height) ?? 0, top), top };
}

function inRing(x: number, y: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** 点（経度・緯度）が建物の形の中か（穴は除く） */
export function inShape([x, y]: [number, number], g: Geometry): boolean {
  const polys = g.type === "Polygon" ? [g.coordinates as number[][][]] : g.type === "MultiPolygon" ? (g.coordinates as number[][][][]) : [];
  return polys.some((rings) => rings.length > 0 && inRing(x, y, rings[0]) && !rings.slice(1).some((r) => inRing(x, y, r)));
}

/**
 * 線が立体に入る高さ（m）。ray(a) は高さ a m のときの線の位置（経度・緯度）。入らなければ null。
 * 線はカメラから遠ざかるほど低くなるので、いちばん高い所で入る建物がいちばん手前
 */
export function entryAltitude(ray: (a: number) => [number, number], g: Geometry, box: { base: number; top: number }): number | null {
  const step = Math.max(0.25, (box.top - box.base) / 400);
  for (let a = box.top; a >= box.base; a -= step) if (inShape(ray(a), g)) return a;
  return inShape(ray(box.base), g) ? box.base : null;
}

/**
 * カメラの位置（メルカトル座標。z も同じ単位）。地図の中心を見下ろす角度・向き・視野角から求める（地形なし）。
 * 中心からカメラまでの距離（画面の画素）= 画面の高さ / 2 / tan(視野角 / 2)、世界全体の幅 = 512 × 2^ズーム 画素
 */
export function cameraPosition(map: Pick<MLMap, "getCenter" | "getZoom" | "getPitch" | "getBearing" | "getVerticalFieldOfView" | "getCanvas">): { x: number; y: number; z: number } {
  const c = MercatorCoordinate.fromLngLat(map.getCenter());
  const fov = (map.getVerticalFieldOfView() * Math.PI) / 180;
  const d = map.getCanvas().clientHeight / 2 / Math.tan(fov / 2) / (512 * 2 ** map.getZoom());
  const p = (map.getPitch() * Math.PI) / 180;
  const b = (map.getBearing() * Math.PI) / 180;
  // カメラは見ている向き（方位 b）の反対側にいる
  return { x: c.x - Math.sin(b) * Math.sin(p) * d, y: c.y + Math.cos(b) * Math.sin(p) * d, z: Math.cos(p) * d };
}

/** 候補（種類つき）の中から、いちばん手前に見えているものを返す。カメラの位置が取れないときは先頭 */
export function pickFrontmost<T extends Hit>(map: MLMap, point: [number, number], hits: { kind: Kind; f: T }[]): { kind: Kind; f: T } | null {
  if (hits.length <= 1) return hits[0] ?? null;
  const cam = cameraPosition(map);
  if (!(cam.z > 0)) return hits[0];
  const ground = MercatorCoordinate.fromLngLat(map.unproject(point));
  const perM = ground.meterInMercatorCoordinateUnits();
  const ray = (a: number): [number, number] => {
    const t = (a * perM) / cam.z;
    const ll = new MercatorCoordinate(ground.x + (cam.x - ground.x) * t, ground.y + (cam.y - ground.y) * t, 0).toLngLat();
    return [ll.lng, ll.lat];
  };
  let best: { kind: Kind; f: T } | null = null;
  let bestA = -1;
  for (const h of hits) {
    const a = entryAltitude(ray, h.f.geometry, drawnBox(h.kind, h.f.properties, (h.f.state ?? {}) as State));
    if (a !== null && a > bestA) {
      best = h;
      bestA = a;
    }
  }
  return best ?? hits[0];
}
