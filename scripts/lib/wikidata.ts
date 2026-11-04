/**
 * Wikidata から建物と企業の関係「候補」を取るための共通処理。
 * Wikidata は CC0（商用・再配布可）だが二次情報なので、結果はすべてレビュー待ちの候補として扱う。
 */
export const UA = process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1";

/** Wikidata の性質 → アプリの役割 */
export const PROPERTY_ROLE: Record<string, { role: string; label: string }> = {
  P127: { role: "owner", label: "所有者" },
  P137: { role: "operator", label: "運営者" },
  P193: { role: "general_contractor", label: "施工者" },
  P88: { role: "developer", label: "発注者・建築主" },
  P178: { role: "developer", label: "開発者" },
  P84: { role: "other", label: "設計者" },
};

export type Row = Record<string, { value: string } | undefined>;
export const qid = (u?: string) => u?.split("/").pop() ?? "";

export async function sparql(q: string): Promise<Row[]> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch("https://query.wikidata.org/sparql", {
      method: "POST",
      headers: { "User-Agent": UA, Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded" },
      body: "query=" + encodeURIComponent(q),
    });
    if (res.ok) return ((await res.json()) as { results: { bindings: Row[] } }).results.bindings;
    console.error(`Wikidata HTTP ${res.status}（${attempt}回目）`);
    // 429 は Retry-After を尊重
    const wait = Number(res.headers.get("retry-after")) || attempt * 15;
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
  throw new Error("Wikidata query failed");
}

/** 対象項目について、性質ごとに関係を取る（建物・構造物に限定、個人は除外） */
export function relationQuery(items: string[]): string {
  const blocks = Object.keys(PROPERTY_ROLE)
    .map((pid) => `{ ?item p:${pid} ?st . ?st ps:${pid} ?val . BIND(wd:${pid} AS ?prop) }`)
    .join(" UNION ");
  return `
SELECT ?item ?itemLabel ?coord ?gone ?prop ?val ?valLabel ?ref ?start ?end ?pointInTime WHERE {
  VALUES ?item { ${items.map((q) => `wd:${q}`).join(" ")} }
  ?item wdt:P31/wdt:P279* wd:Q811979 .
  ${blocks}
  FILTER(isIRI(?val))
  FILTER NOT EXISTS { ?val wdt:P31 wd:Q5 . }
  OPTIONAL { ?item wdt:P625 ?coord . }
  OPTIONAL { ?item wdt:P576 ?gone . }
  OPTIONAL { ?st prov:wasDerivedFrom/pr:P854 ?ref . }
  OPTIONAL { ?st pq:P580 ?start . }
  OPTIONAL { ?st pq:P582 ?end . }
  OPTIONAL { ?st pq:P585 ?pointInTime . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "ja,en". }
}`;
}

export function parsePoint(wkt?: string): [number, number] | null {
  const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(wkt ?? "");
  return m ? [Number(m[1]), Number(m[2])] : null;
}

export type OsmMatch = "osm_wikidata_tag" | "coordinate_in_footprint" | "none";

export interface WikidataRelationCandidate {
  wikidata_item: string;
  building_label: string;
  osm_candidates: string[];
  osm_names: (string | null)[];
  osm_match: OsmMatch;
  coord: string | null;
  wikidata_property: string;
  property_label: string;
  role: string;
  company_wikidata: string;
  company_label: string;
  valid_from: string | null;
  valid_to: string | null;
  point_in_time: string | null;
  reference_urls: string[];
  source_url: string;
  review_flags: string[];
  verification_status: "under_review";
  extraction_method: "import";
  note: string;
}

/**
 * 行を (建物, 性質, 会社) 単位に集約する。
 * matchOsm は項目ID・座標から OSM 建物との対応を返す（呼び出し側の実装：GeoJSON / 全国タイル）。
 */
export async function aggregate(
  rows: Row[],
  matchOsm: (item: string, pt: [number, number] | null) => Promise<{ ids: string[]; names: (string | null)[]; match: OsmMatch }>,
): Promise<WikidataRelationCandidate[]> {
  const map = new Map<string, WikidataRelationCandidate>();
  const matchCache = new Map<string, Awaited<ReturnType<typeof matchOsm>>>();
  for (const r of rows) {
    const item = qid(r.item?.value);
    const pid = qid(r.prop?.value);
    const company = qid(r.val?.value);
    const key = `${item}|${pid}|${company}`;
    let rec = map.get(key);
    if (!rec) {
      let m = matchCache.get(item);
      if (!m) {
        m = await matchOsm(item, parsePoint(r.coord?.value));
        matchCache.set(item, m);
      }
      rec = {
        wikidata_item: item,
        building_label: r.itemLabel?.value ?? item,
        osm_candidates: m.ids,
        osm_names: m.names,
        osm_match: m.match,
        coord: r.coord?.value ?? null,
        wikidata_property: pid,
        property_label: PROPERTY_ROLE[pid]?.label ?? pid,
        role: PROPERTY_ROLE[pid]?.role ?? "other",
        company_wikidata: company,
        company_label: r.valLabel?.value ?? company,
        valid_from: r.start?.value?.slice(0, 10) ?? null,
        valid_to: r.end?.value?.slice(0, 10) ?? null,
        point_in_time: r.pointInTime?.value?.slice(0, 10) ?? null,
        reference_urls: [],
        source_url: `https://www.wikidata.org/wiki/${item}#${pid}`,
        review_flags: [
          ...(m.match === "coordinate_in_footprint" ? ["座標による対応付け：建物内のテナント・施設・駅の可能性。建物単位の関係か要確認"] : []),
          ...(m.match === "none" ? ["OSM建物と未対応"] : []),
          ...(r.gone?.value ? [`Wikidata上で解体・廃止（${r.gone.value.slice(0, 10)}）：過去の建物の可能性`] : []),
          ...(r.end?.value ? ["関係に終了日あり：過去の関係"] : []),
          ...(pid === "P84" ? ["設計者は本アプリの役割一覧外（other扱い）"] : []),
        ],
        verification_status: "under_review",
        extraction_method: "import",
        note: "Wikidata（CC0）由来の候補。一次資料での確認とレビューが必要",
      };
      map.set(key, rec);
    }
    const ref = r.ref?.value;
    if (ref && !rec.reference_urls.includes(ref)) rec.reference_urls.push(ref);
  }
  return [...map.values()].sort((a, b) => a.building_label.localeCompare(b.building_label, "ja"));
}

export function summarize(out: WikidataRelationCandidate[]) {
  const count = (f: (o: WikidataRelationCandidate) => string) =>
    out.reduce<Record<string, number>>((acc, o) => ((acc[f(o)] = (acc[f(o)] ?? 0) + 1), acc), {});
  return {
    relationships: out.length,
    buildings: new Set(out.map((o) => o.wikidata_item)).size,
    with_reference_url: out.filter((o) => o.reference_urls.length).length,
    unflagged: out.filter((o) => !o.review_flags.length).length,
    by_role: count((o) => o.property_label),
    by_osm_match: count((o) => o.osm_match),
  };
}
