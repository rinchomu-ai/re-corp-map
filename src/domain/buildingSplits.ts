/**
 * 地図（OSM）で1つの輪郭になっている別々の建物を、棟ごとに分ける（data/curated/building-splits.json。2026-12-23 利用者の指摘）。
 * 分けた棟は建物候補の層に入れる。候補にある cid は全国の層から外れるので、元の輪郭は二重に出ない（App.tsx の excludeCids）。
 */
type Geometry = { type: "Polygon"; coordinates: number[][][] } | { type: "MultiPolygon"; coordinates: number[][][][] };
export interface SplitPart {
  cid: string;
  name: string;
  levels: number | null;
  /** 資料で分かっている高さ（m）。なければ階数から推定 */
  height?: number;
  basis: string;
  geometry: Geometry;
  /** 建て替えの敷地（輪郭）。この中の、国の3D都市モデルから補った古い建物は出さない */
  clears?: number[][];
  /** 元の建物に付いていた会社のうち、こちらの棟のもの */
  take?: { from: string; company: string; flag: string }[];
}
export interface BuildingSplits {
  checked: string;
  parts: SplitPart[];
}

/** 輪郭の中に点があるか */
function inRing([x, y]: number[], ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}
/** 3D都市モデルから補った建物のうち、建て替えの敷地（clears）の中にあるもの（調査が建て替え前のもの）を除く */
export function withoutCleared<T extends { geometry: { coordinates: unknown } }>(features: T[], splits: BuildingSplits): T[] {
  const rings = splits.parts.flatMap((s) => (s.clears ? [s.clears] : []));
  if (!rings.length) return features;
  return features.filter((f) => {
    let r = f.geometry.coordinates as unknown[];
    while (Array.isArray((r[0] as unknown[])[0])) r = r[0] as unknown[];
    const pts = r as number[][];
    const c = [0, 1].map((k) => pts.reduce((n, p) => n + p[k], 0) / pts.length);
    return !rings.some((ring) => inRing(c, ring));
  });
}

/** OSM に番号がない棟に付けた独自の番号か（OSM へのリンクを出さない） */
export const isOwnShape = (cid: string) => /^(osm:)?way\/9000000\d{5}$/.test(cid);

/** 候補の並びの後ろに、分けた棟を足す（同じ cid が既にあれば置き換える） */
export function splitFeatures<T extends { id: number; properties: { fid: number; candidate_id: string } }>(features: T[], splits: BuildingSplits): unknown[] {
  const cids = new Set(splits.parts.map((s) => `osm:${s.cid}`));
  const last = features.reduce((m, f) => Math.max(m, f.properties.fid), 0);
  return [
    ...features.filter((f) => !cids.has(f.properties.candidate_id)),
    ...splits.parts.map((s, i) => ({
      type: "Feature",
      id: last + i + 1,
      properties: {
        fid: last + i + 1,
        candidate_id: `osm:${s.cid}`,
        name: s.name,
        address: null,
        height_m: s.height ?? null,
        levels: s.levels,
        building: null,
        coverage_status: "building_candidate",
        dup: null,
        render_height: s.height ?? (s.levels ? Math.round(s.levels * 33) / 10 : 9),
        render_min_height: 0,
        render_height_basis: s.height ? "source_height" : s.levels ? "levels_estimate" : "default",
        src_ver: splits.checked,
      },
      geometry: s.geometry,
    })),
  ];
}

type Hints = Record<string, { building_label: string | null; wikidata_item: string; lng: number | null; lat: number | null; items: { company: string; flags?: string[] }[] }>;

/** 元の建物に付いていた会社を、分けた棟へ移す（消さない） */
export function applySplitTakes(hints: Hints, splits: BuildingSplits): number {
  let moved = 0;
  for (const s of splits.parts)
    for (const t of s.take ?? []) {
      const from = hints[t.from];
      const items = from?.items.filter((i) => i.company === t.company) ?? [];
      if (!from || !items.length) continue;
      from.items = from.items.filter((i) => !items.includes(i));
      const to = (hints[s.cid] ??= { building_label: s.name, wikidata_item: "", lng: null, lat: null, items: [] });
      to.items.push(...items.map((i) => ({ ...i, flags: [...(i.flags ?? []).filter((f) => !f.includes("以内の建物")), t.flag] })));
      moved += items.length;
    }
  return moved;
}
