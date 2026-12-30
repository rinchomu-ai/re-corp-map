import { isSingleDotName } from "./jv";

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

/** カードに出す案内文（「予定」と分かるように。竣工も「（予定）」付き） */
export function plannedNotice(p: { name?: unknown; completion?: unknown; levels?: unknown; h?: unknown; developer?: unknown; designer?: unknown; general_contractor?: unknown; confidence?: unknown; note?: unknown }): string {
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  const parts = [`${s(p.name)}：計画中・工事中の建物です（形・位置はおおまか）。`, `竣工：${s(p.completion) || "（予定）"}`];
  const h = Number(p.h);
  if (h > 0) parts.push(`高さ：約${Math.round(h)}m（予定）`);
  if (Number(p.levels) > 0) parts.push(`階数：地上${Number(p.levels)}階（予定）`);
  for (const [k, v] of [["事業者", p.developer], ["設計", p.designer], ["施工", p.general_contractor]] as const) if (s(v)) parts.push(`${k}：${s(v)}`);
  parts.push(`確度：${s(p.confidence) || "未確認"}`);
  if (s(p.note)) parts.push(s(p.note));
  return parts.join("\n");
}

/** 検索用：計画中の建物を「場所」として返す（押すとその建物へ地図が飛ぶ）。名前は「（予定）」付き */
export function plannedSearchPlaces(fc: { features: { properties: { id: string; name: string; completion: string }; geometry: { coordinates: number[][][] } }[] }, normalize: (s: string) => string, query: string) {
  const q = normalize(query.trim());
  if (!q) return [];
  return fc.features
    .filter((f) => normalize(f.properties.name).includes(q) || normalize("予定計画中工事中").includes(q))
    .map((f) => {
      const ring = f.geometry.coordinates[0];
      const lng = ring.reduce((a, c) => a + c[0], 0) / ring.length;
      const lat = ring.reduce((a, c) => a + c[1], 0) / ring.length;
      return { id: f.properties.id, name: f.properties.name, aliases: [] as string[], lng, lat, zoom: 16.5, completion: f.properties.completion };
    });
}

/**
 * 計画中の建物を「参考情報（hints）」の1建物として返す。cid は "planned/<id>"。
 * 事業者・設計・施工が、通常の建物と同じ仕組みで色・凡例・カードの会社欄・検索に出る（未確認の印つき）
 */
export function plannedHintEntries(list: PlannedBuilding[]) {
  const out: Record<string, { building_label: string; wikidata_item: string; lng: number; lat: number; items: Record<string, unknown>[] }> = {};
  const roles: [keyof PlannedBuilding, string, string][] = [["developer", "developer", "開発"], ["designer", "designer", "設計"], ["general_contractor", "general_contractor", "施工"]];
  for (const b of plannedFeatureCollection(list).features) {
    const src = list.find((x) => x.id === b.properties.id)!;
    const ring = b.geometry.coordinates[0];
    const items: Record<string, unknown>[] = [];
    for (const [field, role, label] of roles) {
      const names = String(src[field] ?? "").split(/[、／]/).flatMap((s) => (isSingleDotName(s) ? [s] : s.split("・"))).map((s) => s.trim()).filter(Boolean);
      for (const company of [...new Set(names)]) {
        const wd = `research:${company}`;
        items.push({
          key: `${role}|${wd}`,
          role,
          role_label: label,
          company,
          company_wikidata: wd,
          valid_from: null,
          valid_to: null,
          reference_urls: src.source_urls ?? [],
          flags: ["計画中・工事中の建物（予定）", `確度：${src.confidence ?? "未確認"}`],
          source: "research",
        });
      }
    }
    if (!items.length) continue;
    out[`planned/${b.properties.id}`] = {
      building_label: b.properties.name,
      wikidata_item: "",
      lng: ring.reduce((a, c) => a + c[0], 0) / ring.length,
      lat: ring.reduce((a, c) => a + c[1], 0) / ring.length,
      items,
    };
  }
  return out;
}
