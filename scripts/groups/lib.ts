/**
 * 同じ建物の別ポリゴン（部分）を見つける共通処理。
 * pmtiles（z14）を範囲で読み、ポリゴンを共通のメートル風座標に直して、辺を共有する組を出す。
 */
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { open } from "node:fs/promises";
import { nameSimilarity, normName } from "../lib/locate";

export type Poly = { cid: string; name: string | null; building: string | null; levels: number | null; height: number | null; rings: [number, number][][]; bbox: [number, number, number, number]; area: number; perim: number; lng: number; lat: number };
const EXT = 4096;
export const Z = 14;

export async function openPm(file: string) {
  const fh = await open(file, "r");
  const source: Source = {
    getKey: () => file,
    getBytes: async (offset, length) => {
      const buf = Buffer.alloc(length);
      await fh.read(buf, 0, length, offset);
      return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + length) };
    },
  };
  return { pm: new PMTiles(source), close: () => fh.close() };
}
export const tileOf = (lng: number, lat: number) => {
  const n = 2 ** Z;
  return [Math.floor(((lng + 180) / 360) * n), Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n)] as const;
};
// 全体ピクセル座標（z14, 4096 分割）→ 経緯度
export function toLngLat(gx: number, gy: number): [number, number] {
  const n = 2 ** Z * EXT;
  const lng = (gx / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n))) * 180) / Math.PI;
  return [lng, lat];
}

function ringArea(r: [number, number][]) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]);
  return a / 2;
}

/** 範囲 [tx0..tx1]×[ty0..ty1] のタイルの建物。タイルをまたぐ建物は断片のまま（同じ cid） */
export async function loadPolys(pm: PMTiles, tx0: number, ty0: number, tx1: number, ty1: number): Promise<Poly[]> {
  const out: Poly[] = [];
  for (let tx = tx0; tx <= tx1; tx++)
    for (let ty = ty0; ty <= ty1; ty++) {
      const r = await pm.getZxy(Z, tx, ty);
      if (!r) continue;
      const L = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;
      if (!L) continue;
      for (let i = 0; i < L.length; i++) {
        const f = L.feature(i);
        if (f.type !== 3) continue;
        const p = f.properties as Record<string, unknown>;
        const sc = EXT / L.extent;
        const rings = f.loadGeometry().map((ring) => ring.map((q) => [tx * EXT + q.x * sc, ty * EXT + q.y * sc] as [number, number]));
        if (!rings.length || !rings[0].length) continue;
        let minx = 1e12, miny = 1e12, maxx = -1e12, maxy = -1e12, perim = 0;
        for (const ring of rings) for (let k = 0; k < ring.length; k++) {
          const q = ring[k];
          minx = Math.min(minx, q[0]); maxx = Math.max(maxx, q[0]); miny = Math.min(miny, q[1]); maxy = Math.max(maxy, q[1]);
          const nx = ring[(k + 1) % ring.length];
          perim += Math.hypot(nx[0] - q[0], nx[1] - q[1]);
        }
        const [lng, lat] = toLngLat((minx + maxx) / 2, (miny + maxy) / 2);
        out.push({
          cid: String(p.cid), name: (p.name as string) ?? null, building: typeof p.building === "string" ? p.building : null,
          levels: typeof p.levels === "number" ? p.levels : null, height: typeof p.height === "number" ? p.height : null,
          rings, bbox: [minx, miny, maxx, maxy], area: Math.abs(ringArea(rings[0])), perim, lng, lat,
        });
      }
    }
  return out;
}

/** 1ピクセル単位の長さを m に（緯度で補正） */
export const metersPerUnit = (lat: number) => (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (2 ** Z * EXT);

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** A の外周を細かくサンプリングして、B の外周に tol 以内で接している長さ（単位）を返す */
export function sharedLength(a: Poly, b: Poly, tol: number): number {
  let shared = 0;
  const step = 2;
  for (const ring of a.rings)
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const n = Math.max(1, Math.ceil(len / step));
      for (let s = 0; s < n; s++) {
        const t = (s + 0.5) / n;
        const x = p[0] + (q[0] - p[0]) * t, y = p[1] + (q[1] - p[1]) * t;
        let hit = false;
        for (const rb of b.rings) {
          for (let k = 0; k < rb.length && !hit; k++) {
            const u = rb[k], v = rb[(k + 1) % rb.length];
            if (segDist(x, y, u[0], u[1], v[0], v[1]) <= tol) hit = true;
          }
          if (hit) break;
        }
        if (hit) shared += len / n;
      }
    }
  return shared;
}

export type Pair = { a: Poly; b: Poly; shared: number };
/** 辺を共有する（tol 以内で、長さ minShared 以上）ポリゴンの組 */
export function touchingPairs(polys: Poly[], tol = 1.5, minShared = 6): Pair[] {
  const CELL = 400;
  const grid = new Map<string, number[]>();
  polys.forEach((p, i) => {
    for (let x = Math.floor((p.bbox[0] - tol) / CELL); x <= Math.floor((p.bbox[2] + tol) / CELL); x++)
      for (let y = Math.floor((p.bbox[1] - tol) / CELL); y <= Math.floor((p.bbox[3] + tol) / CELL); y++) {
        const k = x + "," + y;
        (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
      }
  });
  const seen = new Set<string>();
  const out: Pair[] = [];
  for (const idxs of grid.values())
    for (const i of idxs)
      for (const j of idxs) {
        if (j <= i) continue;
        const a = polys[i], b = polys[j];
        if (a.cid === b.cid) continue;
        const key = i + ":" + j;
        if (seen.has(key)) continue;
        seen.add(key);
        if (a.bbox[0] > b.bbox[2] + tol || b.bbox[0] > a.bbox[2] + tol || a.bbox[1] > b.bbox[3] + tol || b.bbox[1] > a.bbox[3] + tol) continue;
        const s = Math.min(sharedLength(a, b, tol), sharedLength(b, a, tol));
        if (s >= minShared) out.push({ a, b, shared: s });
      }
  return out;
}
export { nameSimilarity, normName };
