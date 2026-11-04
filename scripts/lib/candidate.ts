/**
 * 建物候補レイヤーの共通型と処理（ソース非依存）。
 * ソース別アダプターはこの形式に正規化して返す（付録C.2 / C.6）。
 */
import { createHash } from "node:crypto";

export type Ring = [number, number][];
export type PolygonCoords = Ring[]; // [outer, ...holes]

export interface BuildingCandidate {
  candidate_id: string; // `${source_dataset}:${source_feature_id}`
  source_dataset: string; // "osm" | "plateau" ...
  source_feature_id: string;
  source_version_or_date: string; // データ版・スナップショット時刻
  license_reference: string; // sources.json のキー
  last_ingested_at: string;
  last_checked_at: string;
  name: string | null;
  name_alt: string[];
  address: string | null;
  geometry: { type: "Polygon"; coordinates: PolygonCoords } | { type: "MultiPolygon"; coordinates: PolygonCoords[] };
  centroid: [number, number];
  height_m: number | null; // ソースに値がある場合のみ
  levels: number | null;
  min_height_m: number | null;
  building_type: string | null;
  geometry_confidence: "high" | "medium" | "low";
  identity_confidence: "high" | "medium" | "low";
  coverage_status: "building_candidate" | "relationship_unverified" | "relationship_verified" | "needs_review";
  duplicate_cluster_id: string | null;
  content_hash: string; // 差分検出用
  raw_tags: Record<string, string>;
}

export function hashContent(obj: unknown): string {
  return createHash("sha1").update(JSON.stringify(obj)).digest("hex").slice(0, 16);
}

export function ringArea(r: Ring): number {
  // 平面近似（m^2）。東京付近の緯度で十分な精度
  const lat0 = (r.reduce((s, p) => s + p[1], 0) / r.length) * (Math.PI / 180);
  const kx = 111320 * Math.cos(lat0);
  const ky = 110540;
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    a += (r[j][0] * kx) * (r[i][1] * ky) - (r[i][0] * kx) * (r[j][1] * ky);
  }
  return Math.abs(a / 2);
}

export function polygonArea(g: BuildingCandidate["geometry"]): number {
  const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  return polys.reduce((s, p) => s + ringArea(p[0]) - p.slice(1).reduce((h, r) => h + ringArea(r), 0), 0);
}

export function centroidOf(g: BuildingCandidate["geometry"]): [number, number] {
  const ring = g.type === "Polygon" ? g.coordinates[0] : g.coordinates[0][0];
  let x = 0;
  let y = 0;
  const n = ring.length - 1 || 1;
  for (let i = 0; i < n; i++) {
    x += ring[i][0];
    y += ring[i][1];
  }
  return [round6(x / n), round6(y / n)];
}

export const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** ソース差分（付録C.7「同一手順で再取得・差分更新できる」） */
export interface CandidateDiff {
  source_dataset: string;
  from_version: string | null;
  to_version: string;
  added: string[];
  removed: string[];
  changed: string[];
  unchanged_count: number;
}

export function diffCandidates(
  prev: BuildingCandidate[],
  next: BuildingCandidate[],
  source_dataset: string,
  to_version: string,
  from_version: string | null,
): CandidateDiff {
  const p = new Map(prev.map((c) => [c.candidate_id, c]));
  const n = new Map(next.map((c) => [c.candidate_id, c]));
  const added: string[] = [];
  const changed: string[] = [];
  const removed: string[] = [];
  let unchanged = 0;
  for (const [id, c] of n) {
    const old = p.get(id);
    if (!old) added.push(id);
    else if (old.content_hash !== c.content_hash) changed.push(id);
    else unchanged++;
  }
  for (const id of p.keys()) if (!n.has(id)) removed.push(id);
  return { source_dataset, from_version, to_version, added, removed, changed, unchanged_count: unchanged };
}

/**
 * 重複候補の検出（自動統合はしない。needs_review にしてクラスタIDを付けるだけ）
 *  - 代表点が他候補のフットプリント内にあり、面積比が近いもの（同一棟の二重登録の疑い）
 *  - 正規化名が一致し、代表点が 120m 以内のもの（同名の別棟／同一建物の分割の疑い）
 */
export function detectDuplicates(cands: BuildingCandidate[]): Map<string, string> {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    const p = parent.get(x) ?? x;
    if (p === x) return x;
    const r = find(p);
    parent.set(x, r);
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  // グリッドで近傍探索
  const cell = 0.002;
  const grid = new Map<string, BuildingCandidate[]>();
  const key = (x: number, y: number) => `${Math.floor(x / cell)}:${Math.floor(y / cell)}`;
  for (const c of cands) {
    const k = key(c.centroid[0], c.centroid[1]);
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(c);
  }
  const areas = new Map(cands.map((c) => [c.candidate_id, polygonArea(c.geometry)]));
  const norm = (s: string | null) => (s ? s.normalize("NFKC").replace(/\s/g, "").toLowerCase() : null);

  for (const a of cands) {
    const [cx, cy] = [Math.floor(a.centroid[0] / cell), Math.floor(a.centroid[1] / cell)];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        for (const b of grid.get(`${cx + dx}:${cy + dy}`) ?? []) {
          if (b.candidate_id <= a.candidate_id) continue;
          const aa = areas.get(a.candidate_id)!;
          const ba = areas.get(b.candidate_id)!;
          const ratio = Math.min(aa, ba) / Math.max(aa, ba);
          const overlap =
            ratio > 0.6 && (pointInGeometry(a.centroid, b.geometry) || pointInGeometry(b.centroid, a.geometry));
          const na = norm(a.name);
          const sameName = na !== null && na === norm(b.name) && distanceM(a.centroid, b.centroid) < 120;
          if (overlap || sameName) union(a.candidate_id, b.candidate_id);
        }
      }
  }
  const clusters = new Map<string, string[]>();
  for (const c of cands) {
    const r = find(c.candidate_id);
    (clusters.get(r) ?? clusters.set(r, []).get(r)!).push(c.candidate_id);
  }
  const out = new Map<string, string>();
  for (const [root, members] of clusters) {
    if (members.length < 2) continue;
    const id = `dup-${hashContent(root).slice(0, 8)}`;
    for (const m of members) out.set(m, id);
  }
  return out;
}

export function distanceM(a: [number, number], b: [number, number]): number {
  const kx = 111320 * Math.cos((a[1] * Math.PI) / 180);
  return Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 110540);
}

export function pointInRing(pt: [number, number], ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInGeometry(pt: [number, number], g: BuildingCandidate["geometry"]): boolean {
  const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  return polys.some((p) => pointInRing(pt, p[0]) && !p.slice(1).some((h) => pointInRing(pt, h)));
}
