/**
 * OpenStreetMap（Overpass API）建物候補アダプター
 *
 * - ライセンス: ODbL 1.0（© OpenStreetMap contributors）。派生DBを公開利用する場合は ODbL での提供義務が生じ得る。
 * - Overpass 公開インスタンスの利用ポリシー（目安: 1日1万リクエスト未満・1GB未満、識別可能なUser-Agent）を守る。
 *   全国規模の取得は公開Overpassではなく Geofabrik 等の地域抽出PBF + 自前処理で行う設計（docs/ingest-design.md）。
 */
import type { BuildingCandidate, PolygonCoords, Ring } from "../../lib/candidate";
import { centroidOf, hashContent, round6 } from "../../lib/candidate";
import type { IngestContext, IngestResult, SourceAdapter } from "./types";

interface OverpassPoint {
  lat: number;
  lon: number;
}
interface OverpassWay {
  type: "way";
  id: number;
  tags?: Record<string, string>;
  geometry?: OverpassPoint[];
}
interface OverpassRelation {
  type: "relation";
  id: number;
  tags?: Record<string, string>;
  members: { type: string; ref: number; role: string; geometry?: OverpassPoint[] }[];
}
interface OverpassResponse {
  osm3s?: { timestamp_osm_base?: string };
  elements: (OverpassWay | OverpassRelation)[];
}

const toRing = (pts: OverpassPoint[]): Ring => pts.map((p) => [round6(p.lon), round6(p.lat)]);
const closed = (r: Ring) => r.length >= 4 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1];

/** 分割されたウェイを連結してリングにする（マルチポリゴン用の最小実装） */
export function assembleRings(segments: Ring[]): { rings: Ring[]; unclosed: number } {
  const rings: Ring[] = [];
  const pool = segments.map((s) => [...s]);
  let unclosed = 0;
  while (pool.length) {
    let cur = pool.shift()!;
    let progress = true;
    while (!closed(cur) && progress) {
      progress = false;
      const end = cur[cur.length - 1];
      for (let i = 0; i < pool.length; i++) {
        const s = pool[i];
        const same = (a: [number, number], b: [number, number]) => a[0] === b[0] && a[1] === b[1];
        if (same(s[0], end)) cur = cur.concat(s.slice(1));
        else if (same(s[s.length - 1], end)) cur = cur.concat([...s].reverse().slice(1));
        else continue;
        pool.splice(i, 1);
        progress = true;
        break;
      }
    }
    if (closed(cur)) rings.push(cur);
    else unclosed++;
  }
  return { rings, unclosed };
}

export function parseMeters(v: string | undefined): number | null {
  if (!v) return null;
  const m = v.trim().match(/^(\d+(?:\.\d+)?)\s*(m)?$/);
  return m ? Number(m[1]) : null;
}
export function parseIntOrNull(v: string | undefined): number | null {
  if (!v) return null;
  const n = Number(v.trim());
  return Number.isInteger(n) && n >= 0 && n < 300 ? n : null;
}

export function osmAddress(t: Record<string, string>): string | null {
  if (t["addr:full"]) return t["addr:full"];
  const parts = [
    t["addr:province"],
    t["addr:city"],
    t["addr:suburb"],
    t["addr:quarter"],
    t["addr:neighbourhood"],
    t["addr:block_number"],
    t["addr:housenumber"],
  ].filter(Boolean);
  if (parts.length < 2) return null; // 断片的な住所は表示しない（推測補完しない）
  return parts.join(" ");
}

export function osmElementToCandidate(
  el: OverpassWay | OverpassRelation,
  version: string,
  now: string,
): BuildingCandidate | { error: string } {
  const tags = el.tags ?? {};
  let geometry: BuildingCandidate["geometry"];
  let geometry_confidence: BuildingCandidate["geometry_confidence"] = "medium";

  if (el.type === "way") {
    if (!el.geometry || el.geometry.length < 4) return { error: "geometry missing" };
    const ring = toRing(el.geometry);
    if (!closed(ring)) return { error: "way not closed" };
    geometry = { type: "Polygon", coordinates: [ring] };
  } else {
    const outers = el.members.filter((m) => m.type === "way" && m.role !== "inner" && m.geometry).map((m) => toRing(m.geometry!));
    const inners = el.members.filter((m) => m.type === "way" && m.role === "inner" && m.geometry).map((m) => toRing(m.geometry!));
    const o = assembleRings(outers);
    const i = assembleRings(inners);
    if (!o.rings.length) return { error: "multipolygon outer could not be assembled" };
    if (o.unclosed || i.unclosed) geometry_confidence = "low";
    // 内側リングは包含する外側リングに割り当て（簡易: 先頭点で判定）
    const polys: PolygonCoords[] = o.rings.map((r) => [r]);
    for (const h of i.rings) {
      const target = polys.find((p) => pointInRingSimple(h[0], p[0]));
      if (target) target.push(h);
    }
    geometry = polys.length === 1 ? { type: "Polygon", coordinates: polys[0] } : { type: "MultiPolygon", coordinates: polys };
  }

  const name = tags["name:ja"] ?? tags.name ?? null;
  const name_alt = [tags.name, tags["name:en"], tags.alt_name, tags.old_name, tags.official_name]
    .filter((x): x is string => !!x && x !== name);
  const height_m = parseMeters(tags.height);
  const levels = parseIntOrNull(tags["building:levels"]);
  const min_height_m = parseMeters(tags.min_height);
  const source_feature_id = `${el.type}/${el.id}`;
  const content = { geometry, tags };
  return {
    candidate_id: `osm:${source_feature_id}`,
    source_dataset: "osm",
    source_feature_id,
    source_version_or_date: version,
    license_reference: "osm",
    last_ingested_at: now,
    last_checked_at: now,
    name,
    name_alt: [...new Set(name_alt)],
    address: osmAddress(tags),
    geometry,
    centroid: centroidOf(geometry),
    height_m,
    levels,
    min_height_m,
    building_type: tags.building ?? null,
    geometry_confidence,
    // OSMの1地物＝1棟とは限らない（棟の分割・統合はソースのマッピング次第）ため medium 以下
    identity_confidence: name ? "medium" : "low",
    coverage_status: "building_candidate",
    duplicate_cluster_id: null,
    content_hash: hashContent(content),
    raw_tags: tags,
  };
}

function pointInRingSimple(pt: [number, number], ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const osmOverpassAdapter: SourceAdapter = {
  id: "osm",
  licenseKey: "osm",
  async fetch(ctx: IngestContext): Promise<IngestResult> {
    const [w, s, e, n] = ctx.bbox;
    const query = `[out:json][timeout:120];(way["building"](${s},${w},${n},${e});relation["building"]["type"="multipolygon"](${s},${w},${n},${e}););out body geom;`;
    const url = process.env.OVERPASS_URL ?? "https://overpass-api.de/api/interpreter";
    ctx.log(`Overpass: ${url}`);
    let res: Response | null = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      res = await fetch(url, {
        method: "POST",
        headers: { "User-Agent": ctx.userAgent, "Content-Type": "application/x-www-form-urlencoded" },
        body: "data=" + encodeURIComponent(query),
      });
      if (res.ok) break;
      if (res.status !== 429 && res.status < 500) break;
      ctx.log(`HTTP ${res.status}、${attempt * 30}秒待って再試行`);
      await new Promise((r) => setTimeout(r, attempt * 30_000));
    }
    if (!res || !res.ok) throw new Error(`Overpass HTTP ${res?.status}: ${(await res?.text())?.slice(0, 300)}`);
    const json = (await res.json()) as OverpassResponse;
    const version = json.osm3s?.timestamp_osm_base ?? ctx.now;
    const candidates: BuildingCandidate[] = [];
    const errors: IngestResult["errors"] = [];
    for (const el of json.elements) {
      const c = osmElementToCandidate(el, version, ctx.now);
      if ("error" in c) errors.push({ feature: `${el.type}/${el.id}`, error: c.error });
      else candidates.push(c);
    }
    return { source_dataset: "osm", source_version_or_date: version, candidates, errors, meta: { element_count: json.elements.length } };
  },
};
