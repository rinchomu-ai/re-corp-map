/** 計画中・工事中の建物（形がまだ地図にないもの）。data/curated/planned-buildings.json → public/data/planned.json */
export type PlannedBuilding = {
  id: string;
  name: string;
  polygon: [number, number][];
  height?: number;
  levels?: number;
  completion?: string;
  developer?: string;
  designer?: string;
  general_contractor?: string;
  source_urls?: string[];
  note?: string;
  confidence?: string;
  /** 実際の建物が地図に入ったときの cid。入っていれば計画中の表示は出さない */
  replaced_by?: string;
};

export const PLANNED_LEVEL_M = 3.8;

export const plannedName = (name: string) => (name.startsWith("（予定）") ? name : `（予定）${name}`);
export const plannedCompletion = (c?: string) => (c ? `${c}（予定）` : "（予定）");

/** 描く高さ（m）：高さ優先、なければ階数×3.8m、どちらもなければ30m */
export function plannedHeight(b: Pick<PlannedBuilding, "height" | "levels">): number {
  if (b.height && b.height > 0) return b.height;
  if (b.levels && b.levels > 0) return b.levels * PLANNED_LEVEL_M;
  return 30;
}

const validPoly = (p: unknown): p is [number, number][] =>
  Array.isArray(p) && p.length >= 3 && p.every((c) => Array.isArray(c) && c.length === 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]) && c[0] >= 122 && c[0] <= 154 && c[1] >= 20 && c[1] <= 46);

export function plannedFeatureCollection(list: PlannedBuilding[]) {
  const features = list
    .filter((b) => b.id && b.name && validPoly(b.polygon) && !b.replaced_by)
    .map((b) => {
      const ring = b.polygon.slice();
      const [f, l] = [ring[0], ring[ring.length - 1]];
      if (f[0] !== l[0] || f[1] !== l[1]) ring.push(f);
      return {
        type: "Feature" as const,
        id: b.id,
        properties: {
          id: b.id,
          name: plannedName(b.name),
          h: plannedHeight(b),
          levels: b.levels ?? null,
          completion: plannedCompletion(b.completion),
          developer: b.developer ?? "",
          designer: b.designer ?? "",
          general_contractor: b.general_contractor ?? "",
          source_urls: b.source_urls ?? [],
          note: b.note ?? "",
          confidence: b.confidence ?? "未確認",
          planned: true,
        },
        geometry: { type: "Polygon" as const, coordinates: [ring] },
      };
    });
  return { type: "FeatureCollection" as const, features };
}
