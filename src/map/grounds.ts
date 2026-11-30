/**
 * 広い敷地（皇居・公園・病院や学校・大学の敷地・墓地・自衛隊など）の中の建物を、1つの施設としてまとめて選ぶ（2026-11-30 ユーザー指示）
 * - 下地の地図（OpenMapTiles の park・landuse）の敷地の形を使う。名前のデータがない建物も、敷地の中ならまとめられる
 * - 住宅地・商業地・工業地域など、別々の会社の建物が集まる広い区域は対象にしない
 * - 敷地は地図のタイルで切れているので、同じ敷地（同じ番号）の切れ端を全部合わせて中かどうかを見る
 */
export type Ring = [number, number][];
export interface Ground {
  id: string;
  name: string | null;
  cls: string;
  rings: Ring[];
}

/** まとめる敷地の種類（landuse の class） */
export const GROUND_LANDUSE = new Set(["hospital", "school", "university", "college", "kindergarten", "military", "cemetery", "stadium", "zoo", "theme_park", "prison", "library"]);
/** park の class のうち、国立公園など広すぎるものは外す */
const PARK_EXCLUDE = new Set(["national_park", "protected_area", "nature_reserve", "forest"]);

/** 点が輪の中か（偶奇判定） */
export function inRing(pt: [number, number], ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export const inGround = (pt: [number, number], g: Ground) => g.rings.some((r) => inRing(pt, r));

/** 図形の外側の輪（Polygon・MultiPolygon） */
export function outerRings(geom: { type: string; coordinates: unknown }): Ring[] {
  if (geom.type === "Polygon") return [(geom.coordinates as Ring[])[0]];
  if (geom.type === "MultiPolygon") return (geom.coordinates as Ring[][]).map((p) => p[0]);
  return [];
}

/** 図形のおおよその中心（外側の輪の点の平均） */
export function centroidOf(geom: { type: string; coordinates: unknown }): [number, number] | null {
  const r = outerRings(geom)[0];
  if (!r?.length) return null;
  let x = 0;
  let y = 0;
  for (const [a, b] of r) (x += a), (y += b);
  return [x / r.length, y / r.length];
}

/** 輪の面積（おおよその m²） */
export function ringArea(r: Ring): number {
  const lat = (r[0]?.[1] ?? 35) * (Math.PI / 180);
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return Math.abs(s / 2) * 111320 * 111320 * Math.cos(lat);
}

interface SourceFeature {
  id?: string | number;
  properties: Record<string, unknown>;
  geometry: { type: string; coordinates: unknown };
}
/** 地図の敷地の切れ端から、同じ敷地ごとにまとめる */
export function groundsFrom(features: { layer: "park" | "landuse"; f: SourceFeature }[]): Ground[] {
  const m = new Map<string, Ground>();
  for (const { layer, f } of features) {
    const cls = String(f.properties.class ?? "");
    if (layer === "landuse" && !GROUND_LANDUSE.has(cls)) continue;
    if (layer === "park" && PARK_EXCLUDE.has(cls)) continue;
    const name = (f.properties["name:ja"] ?? f.properties.name_ja ?? f.properties.name ?? null) as string | null;
    const id = `${layer}:${f.id ?? `${cls}:${name ?? ""}`}`;
    const g = m.get(id) ?? { id, name, cls, rings: [] };
    g.rings.push(...outerRings(f.geometry));
    if (!g.name && name) g.name = name;
    m.set(id, g);
  }
  return [...m.values()];
}

/** 点を含む敷地のうち、いちばん小さいもの（病院の敷地が公園の中にあるときは病院） */
export function groundAt(pt: [number, number], grounds: Ground[]): Ground | null {
  const hits = grounds.filter((g) => inGround(pt, g));
  if (!hits.length) return null;
  const area = (g: Ground) => g.rings.reduce((s, r) => s + ringArea(r), 0);
  return hits.sort((a, b) => area(a) - area(b))[0];
}
