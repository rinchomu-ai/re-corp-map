/**
 * 公開データの生成（公開ゲートを通過したものだけを public/data に書き出す）
 *
 *   public/data/candidates.geojson  建物候補レイヤー（描画用の最小プロパティのみ）
 *   public/data/real/bundle.json    実データ：確認済み企業関係レイヤー
 *   public/data/demo/bundle.json    デモ：架空データ
 *   data/reports/withheld-*.json    公開差し止めの理由（非公開）
 */
import { searchedOf } from "../src/domain/unknownReasons";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BuildingCandidate } from "./lib/candidate";
import { nameSimilarity } from "./lib/locate";
import { isJvName, splitJv, splitMulti } from "../src/domain/jv";
import { buildKnown, cleanCompany, stripLabels, stripTitle } from "../src/domain/companyClean";
import { buildTenure } from "./lib/tenure";
import { shardHintsIndex, splitHints, type HintsFile } from "../src/domain/hints";
import { hintBucket } from "../src/domain/hintBucket";
import { applyBuildingGroups, type BuildingGroup } from "../src/domain/buildingGroups";
import { applyPublishGate, type BundleMode } from "../src/domain/publish";
import { isPublishableSponsor, type ReitSponsorsFile } from "../src/domain/reitSponsors";
import { isWithheldUrl } from "../src/domain/withheld";
import { buildTrivia } from "./trivia/build";
import type { Building, BuildingImage, Company, Evidence, Facility, PublicBundle, Relationship } from "../src/domain/types";
import { writeUnconfirmed } from "./tall/unconfirmed";
import { applySplitTakes, splitFeatures, withoutCleared, type BuildingSplits } from "../src/domain/buildingSplits";
import { insidePoint } from "../src/domain/insidePoint";
import { indexJoins, joinSplitNames, type NameJoin } from "../src/domain/nameJoins";
import { applyRelationExclusions, isExcludedRelation, type RelationExclusion } from "../src/domain/relationExclusions";
import { applyBuildingMoves, type BuildingMove } from "../src/domain/buildingMoves";
import { plannedFeatureCollection, plannedHintEntries, type PlannedBuilding } from "../src/domain/planned";
import { constructionPublic, type ConstructionSite } from "../src/domain/construction";

const ROOT = join(import.meta.dirname, "..");
const read = <T>(p: string, fb: T): T => (existsSync(join(ROOT, p)) ? (JSON.parse(readFileSync(join(ROOT, p), "utf8")) as T) : fb);
const write = (p: string, v: unknown) => {
  mkdirSync(join(ROOT, p, ".."), { recursive: true });
  const s = JSON.stringify(v) + "\n";
  // PC が混んでいると、ほかのソフトが一瞬つかんでいて書けないことがある（UNKNOWN・EBUSY・EPERM）。少し待って書き直す（2026-12-30）
  for (let i = 0; ; i++) {
    try {
      return writeFileSync(join(ROOT, p), s);
    } catch (e) {
      if (i >= 8 || !["UNKNOWN", "EBUSY", "EPERM"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400 * (i + 1));
    }
  }
};

const sources = read<Record<string, { name: string; attribution_text: string; license: string; license_url: string }>>(
  "data/sources/sources.json",
  {},
);
const { candidates } = read<{ candidates: BuildingCandidate[] }>("data/ingest/osm/candidates.json", { candidates: [] });

// ---- 建物候補レイヤー ----
const r1 = (n: number) => Math.round(n * 10) / 10;
const features = candidates.map((c, i) => {
  let render_height = 9;
  let basis: "source_height" | "levels_estimate" | "default" = "default";
  if (c.height_m) {
    render_height = c.height_m;
    basis = "source_height";
  } else if (c.levels) {
    render_height = c.levels * 3.3;
    basis = "levels_estimate";
  }
  return {
    type: "Feature",
    id: i + 1,
    properties: {
      fid: i + 1,
      candidate_id: c.candidate_id,
      name: c.name,
      address: c.address,
      height_m: c.height_m, // ソースに値がある場合のみ（表示可）
      levels: c.levels,
      building: c.building_type,
      coverage_status: c.coverage_status,
      dup: c.duplicate_cluster_id,
      render_height: r1(render_height),
      render_min_height: r1(Math.min(c.min_height_m ?? 0, render_height - 1)),
      render_height_basis: basis,
      src_ver: c.source_version_or_date,
    },
    geometry: c.geometry,
    // 代表点は検索用
    bbox: undefined,
  };
});
// 地図で1つの形になっている別々の建物を分ける（data/curated/building-splits.json。2026-12-23）
const splits = read<BuildingSplits>("data/curated/building-splits.json", { checked: "", parts: [] });
write("public/data/candidates.geojson", { type: "FeatureCollection", features: splitFeatures(features, splits) });
// 建て替えの敷地に残っている、3D都市モデルの古い建物を外す（モデルの調査が建て替え前。2026-12-29）
for (const s of splits.parts.filter((p) => p.clears)) {
  const [w, e] = [0, 1].map((i) => Math[i ? "max" : "min"](...s.clears!.map((p) => p[0])));
  const [so, n] = [0, 1].map((i) => Math[i ? "max" : "min"](...s.clears!.map((p) => p[1])));
  for (const a of read<{ areas: { key: string; bbox: number[] }[] }>("public/data/plateau/index.json", { areas: [] }).areas) {
    if (a.bbox[0] > e || a.bbox[2] < w || a.bbox[1] > n || a.bbox[3] < so) continue;
    const f = `public/data/plateau/${a.key}-extra.geojson`;
    const fc = read<{ features: { geometry: { coordinates: unknown } }[] } | null>(f, null);
    const keep = fc && withoutCleared(fc.features, splits);
    if (fc && keep && keep.length < fc.features.length) {
      console.log({ cleared: s.name, file: a.key, removed: fc.features.length - keep.length });
      write(f, { ...fc, features: keep });
    }
  }
}

function bundle(mode: BundleMode, dir: string): PublicBundle {
  const input = {
    buildings: read<Building[]>(`${dir}/buildings.json`, []),
    companies: read<Company[]>(`${dir}/companies.json`, []),
    relationships: read<Relationship[]>(`${dir}/relationships.json`, []),
    evidence: read<Evidence[]>(`${dir}/evidence.json`, []),
  };
  const g = applyPublishGate(input, mode);
  const bIds = new Set(g.buildings.map((b) => b.building_id));
  write(`data/reports/withheld-${mode}.json`, g.withheld);
  const facilities = read<Facility[]>(`${dir}/facilities.json`, []).filter((f) => mode === "demo" || !f.is_fictional);
  const images = read<BuildingImage[]>(`${dir}/images.json`, []).filter((im) => im.review_status === "verified" && bIds.has(im.building_id));
  return {
    mode,
    generated_at: new Date().toISOString(),
    buildings: g.buildings,
    companies: g.companies,
    relationships: g.relationships,
    evidence: g.evidence,
    facilities,
    images,
    attributions: ["osm", "openfreemap", "plateau", "houjin", "kaigo", "wamnet", "kokode", "abr", "tokyozaisan", "kouseikyoku", "mextuniv", "kanchomeibo", "opendata"].map((k) => ({
      source: sources[k]?.name ?? k,
      text: sources[k]?.attribution_text ?? "",
      license: sources[k]?.license ?? "",
      url: sources[k]?.license_url ?? "",
    })),
    stats: {
      candidate_count: candidates.length,
      published_building_count: g.buildings.length,
      published_relationship_count: g.relationships.length,
      withheld_relationship_count: g.withheld.length,
    },
  };
}

// ---- 未検証の参考情報（Wikidata由来の関係候補）----
// 公開ゲートを通った「確認済み関係」とは別ファイル・別表示。仕様§2.4「要確認情報は明確に注記」に基づく。
// 誤対応が多い「座標による対応付け」は含めず、OSM の wikidata タグで建物が特定できたものだけを載せる。
type WdCand = {
  wikidata_item: string; building_label: string; osm_candidates: string[]; osm_match: string; role: string;
  property_label: string; company_label: string; company_wikidata: string; valid_from: string | null; valid_to: string | null;
  reference_urls: string[]; review_flags: string[]; coord: string | null; osm_names?: (string | null)[];
};
const localCentroid = new Map(candidates.map((c) => [c.source_feature_id, c.centroid]));
const hintSources = ["data/ingest/wikidata/relationship-candidates.json", "data/ingest/wikidata/japan-relationship-candidates.json"];
const hints: Record<string, { building_label: string; wikidata_item: string; lng: number | null; lat: number | null; items: unknown[] }> = {};
let hintCount = 0;
for (const f of hintSources) {
  for (const c of read<{ candidates: WdCand[] }>(f, { candidates: [] }).candidates) {
    // 以前の取得分では設計者（P84）を other で保存していた（2026-11-20 から役割「設計」）
    if (c.role === "other" && c.property_label === "設計者") c.role = "designer";
    if (c.role === "other") continue;
    // 座標だけの対応付けはテナント・駅などの取り違えが多いので、建物名も一致する場合だけ採用
    const coordOk =
      c.osm_match === "coordinate_in_footprint" &&
      !c.review_flags.some((f) => f.includes("解体")) &&
      nameSimilarity(c.building_label, c.osm_names?.[0] ?? null) >= 0.6;
    if (c.osm_match !== "osm_wikidata_tag" && !coordOk) continue;
    for (const oc of c.osm_candidates) {
      const cid = oc.replace(/^osm:/, "");
      // ピン位置：初期エリアは OSM 形状の代表点、それ以外は Wikidata の座標
      const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(c.coord ?? "");
      const lc = localCentroid.get(cid);
      const pos = lc ?? (m ? [Number(m[1]), Number(m[2])] : null);
      const h = (hints[cid] ??= {
        building_label: c.building_label,
        wikidata_item: c.wikidata_item,
        lng: pos ? Math.round(pos[0] * 1e6) / 1e6 : null,
        lat: pos ? Math.round(pos[1] * 1e6) / 1e6 : null,
        items: [],
      });
      const key = `${c.role}|${c.company_wikidata}`;
      if ((h.items as { key: string }[]).some((x) => x.key === key)) continue;
      h.items.push({
        key,
        role: c.role,
        role_label: c.property_label,
        company: c.company_label,
        company_wikidata: c.company_wikidata,
        valid_from: c.valid_from,
        valid_to: c.valid_to,
        reference_urls: c.reference_urls,
        flags: c.review_flags,
        source: "wikidata",
      });
      hintCount++;
    }
  }
}

// ---- 日本語版ウィキペディアの建物記事（jawiki-buildings.ts で自動取得・未検証）----
// 建物名が地図と食い違うもの・位置が建物の外のものは載せない（取り違えを避ける）
type JwBuilding = {
  title: string; url: string; wikidata_item: string | null; lng: number | null; lat: number | null; osm_cid: string | null;
  relations: { role: string; label: string; company: string; company_id: string; jv: string | null }[]; review_flags: string[];
  /** 既定はウィキペディア。ゼネコン公式サイトの施工実績（gc-works.ts）は official_site */
  source?: "jawiki" | "official_site" | "wikidata";
};
// 建物記事の情報欄（jawiki-buildings.ts）＋ J-REIT・ゼネコンの記事の一覧（jawiki-company-lists.ts）
const jwAll = [
  ...read<{ buildings: JwBuilding[] }>("data/ingest/jawiki/building-relations.json", { buildings: [] }).buildings,
  ...read<{ buildings: JwBuilding[] }>("data/ingest/jawiki/company-lists.json", { buildings: [] }).buildings,
  // 不動産会社の記事の主な物件の一覧（jawiki-company-lists.ts --dev）
  ...read<{ buildings: JwBuilding[] }>("data/ingest/jawiki/developer-lists.json", { buildings: [] }).buildings,
  ...read<{ buildings: JwBuilding[] }>("data/ingest/gc-official/works.json", { buildings: [] }).buildings,
  ...read<{ buildings: JwBuilding[] }>("data/ingest/jawiki/focus-by-name.json", { buildings: [] }).buildings,
  // 施工・管理会社などしか分からない建物の、所有者・運営者・事業主（記事の情報欄と本文から。scripts/focus/nocolor-owner.ts）
  ...read<{ buildings: JwBuilding[] }>("data/ingest/jawiki/nocolor-owner.json", { buildings: [] }).buildings,
  // 上のどれでも分からなかった建物の、建物名からの推定（県庁・市立○○、会社名＋本社、ホテル・マンションのブランド。scripts/focus/nocolor-name.ts）
  ...read<{ buildings: JwBuilding[] }>("data/ingest/name-inferred/nocolor-name.json", { buildings: [] }).buildings,
  // 建物名のブランド・頭の言葉から推定した分譲会社（ほかの情報がない建物も。scripts/tiles/brand-all.ts。2026-12-03）
  ...read<{ buildings: JwBuilding[] }>("data/ingest/name-inferred/brand-all.json", { buildings: [] }).buildings,
  // 「都営・県営・市営…」の建物の運営自治体（scripts/focus/public-housing-owner.ts）。推定・未確認
  ...read<{ buildings: JwBuilding[] }>("data/ingest/name-inferred/public-housing.json", { buildings: [] }).buildings,
  // それでも分からなかった建物を、1棟ずつウェブ検索で調べた結果（scripts/focus/nocolor-web-add.mjs で記録）
  ...read<{ buildings: JwBuilding[] }>("data/ingest/web/nocolor-web.json", { buildings: [] }).buildings,
  // ゼネコン施工実績のうち、位置は分かるが地図の建物を特定できない実績（ピンで表示。2026-11-26 別セッション作成）
  ...read<{ buildings: JwBuilding[] }>("data/ingest/gc-pins/gc-pins.json", { buildings: [] }).buildings,
  ...read<{ buildings: JwBuilding[] }>("data/ingest/developer-offices/buildings.json", { buildings: [] }).buildings,
  // 公共施設（自治体の指定管理者一覧など。scripts/public-facilities/to-map.ts）：設置者と指定管理者。未確認
  ...read<{ buildings: JwBuilding[] }>("data/public-facilities/map-buildings.json", { buildings: [] }).buildings,
  // 公共施設のウィキペディア記事（博物館・図書館・体育館などの情報欄。scripts/public-facilities/jawiki-facilities.ts）
  ...read<{ buildings: JwBuilding[] }>("data/public-facilities/jawiki-facilities.json", { buildings: [] }).buildings,
  // 公共施設の Wikidata 項目（運営者・所有者・施工。scripts/public-facilities/wikidata-facilities.ts）
  ...read<{ buildings: JwBuilding[] }>("data/public-facilities/wikidata-facilities.json", { buildings: [] }).buildings,
  // 国土数値情報（学校・市区町村役場等及び公的集会施設。CC BY 4.0。scripts/public-facilities/ksj-to-map.ts）：設置者
  ...read<{ buildings: JwBuilding[] }>("data/public-facilities/ksj-buildings.json", { buildings: [] }).buildings,
];
// 公共施設（自治体の一覧・ウィキペディアの施設記事・Wikidata の施設）で地図の建物を特定できなかったものは、
// 記事の座標や住所から付けた位置に「ピン」として出す（建物の形には結び付けない。2026-11-21 ユーザー指示）
const PUBLIC_FACILITY = /公共施設の公表資料|施設記事の情報欄|Wikidata の施設項目/;
for (const b of jwAll) {
  const badBuilding = !b.osm_cid || b.review_flags.some((f) => /一致しない|建物の外/.test(f));
  // 公共施設に加えて、地図に建物がないだけ（名前の不一致ではない）で位置が分かるものもピンで出す（2026-11-25 ユーザー指示「埋め込める情報は全部」）
  const noBuildingOnly = !b.osm_cid && !b.review_flags.some((f) => /一致しない|建物の外/.test(f));
  const asPin = badBuilding && b.lng != null && b.lat != null && (b.review_flags.some((f) => PUBLIC_FACILITY.test(f)) || noBuildingOnly);
  if (badBuilding && !asPin) continue;
  if (asPin) b.review_flags = [...b.review_flags.filter((f) => !/一致しない|建物の外|建物がない|特定できず/.test(f)), "地図の建物は特定できず、記事の座標・住所の位置にピンで表示"];
  const cid = asPin ? `pt:${b.lng!.toFixed(5)},${b.lat!.toFixed(5)}` : b.osm_cid!;
  const lc = localCentroid.get(cid);
  const h = (hints[cid] ??= { building_label: b.title.replace(/\s*\(.*\)$/, ""), wikidata_item: b.wikidata_item ?? "", lng: lc?.[0] ?? b.lng, lat: lc?.[1] ?? b.lat, items: [] });
  const items = h.items as { key: string; company_wikidata: string; flags: string[]; reference_urls: string[]; source: string }[];
  for (const r of b.relations) {
    const qid = r.company_id.replace(/^jw:/, "jw:");
    const key = `${r.role}|${qid}`;
    const existing = items.find((x) => x.key === key);
    if (existing) {
      if (b.url && !existing.reference_urls.includes(b.url)) existing.reference_urls.push(b.url);
      const also = b.source === "official_site" ? "公式サイトにも掲載" : "ウィキペディアにも記載";
      if (existing.source !== (b.source ?? "jawiki") && !existing.flags.includes(also)) existing.flags.push(also);
      continue;
    }
    items.push({
      key,
      role: r.role,
      role_label: r.label,
      company: r.company,
      company_wikidata: qid,
      valid_from: null,
      valid_to: null,
      reference_urls: b.url ? [b.url] : [],
      flags: [...b.review_flags, ...(r.jv ? [`JV：${r.jv}`] : [])],
      source: b.source ?? "jawiki",
    } as never);
    hintCount++;
  }
}

// ---- OSM の operator / owner タグ（osm-operators.ts で抽出・未検証、ODbL）----
// 店舗・郵便局・交番など「建物の中の施設の運営者」になりやすいものは除き、名前のある建物だけ載せる
type OsmTag = { cid: string; name: string | null; operator: string | null; operator_wikidata: string | null; owner: string | null; lng: number; lat: number };
const FACILITY_NAME = /(店|局|交番|駐在所|出張所|営業所|支店|支所|センター|ステーション|SS|サービスエリア)$/;
const NOT_COMPANY = /^(管理組合|自治会|町内会|個人|private|不明)$/i;
for (const t of read<{ buildings: OsmTag[] }>("data/ingest/osm-tags/relations.json", { buildings: [] }).buildings) {
  if (!t.name || FACILITY_NAME.test(t.name)) continue;
  const lc = localCentroid.get(t.cid);
  for (const [role, label, company, qid] of [
    ["operator", "運営者", t.operator, t.operator_wikidata],
    ["owner", "所有者", t.owner, null],
  ] as const) {
    if (!company || NOT_COMPANY.test(company.trim())) continue;
    const h = (hints[t.cid] ??= { building_label: t.name, wikidata_item: "", lng: lc?.[0] ?? t.lng, lat: lc?.[1] ?? t.lat, items: [] });
    const id = qid ?? `osm:${company.trim()}`;
    const key = `${role}|${id}`;
    const items = h.items as { key: string; flags: string[]; source: string }[];
    const existing = items.find((x) => x.key === key);
    if (existing) {
      if (!existing.flags.includes("OSMのタグにも記載")) existing.flags.push("OSMのタグにも記載");
      continue;
    }
    items.push({
      key,
      role,
      role_label: label,
      company: company.trim(),
      company_wikidata: id,
      valid_from: null,
      valid_to: null,
      reference_urls: [`https://www.openstreetmap.org/${t.cid}`],
      flags: ["OSMのタグ（地図の有志編集者が記録）。建物内の施設の運営者の場合あり"],
      source: "osm",
    } as never);
    hintCount++;
  }
}

// ---- 建物名のブランドからの推定（brand-buildings.ts。未検証）----
// 分譲マンションのブランドは「分譲時の開発会社」。同じ会社・役割が他の情報源にあれば、そちらに一致の印を付けるだけ
type BrandHit = { cid: string; name: string; company: string; company_id: string; role: string; role_label: string; note: string; lng: number; lat: number };
for (const t of [
  ...read<{ buildings: BrandHit[] }>("data/ingest/brands/relations.json", { buildings: [] }).buildings,
  // 建物名がなく、中の施設名（ホテル名など）から当てたもの（brand-poi.ts）
  ...read<{ buildings: BrandHit[] }>("data/ingest/brands/relations-poi.json", { buildings: [] }).buildings,
  // 上書き・調査で付いた名前から当てたもの（focus/brand-from-index.mjs。2026-12-31）
  ...read<{ buildings: BrandHit[] }>("data/ingest/brands/relations-index.json", { buildings: [] }).buildings,
]) {
  const lc = localCentroid.get(t.cid);
  const h = (hints[t.cid] ??= { building_label: t.name, wikidata_item: "", lng: lc?.[0] ?? t.lng, lat: lc?.[1] ?? t.lat, items: [] });
  const items = h.items as { key: string; company_wikidata: string; role: string; flags: string[]; source: string }[];
  const same = items.find((x) => x.company_wikidata === t.company_id && (x.role === t.role || (t.role === "developer" && x.role === "owner")));
  if (same) {
    if (!same.flags.includes("建物名のブランドとも一致")) same.flags.push("建物名のブランドとも一致");
    continue;
  }
  items.push({
    key: `${t.role}|${t.company_id}`,
    role: t.role,
    role_label: t.role_label,
    company: t.company,
    company_wikidata: t.company_id,
    valid_from: null,
    valid_to: null,
    reference_urls: [`https://www.openstreetmap.org/${t.cid}`],
    flags: [t.note],
    source: "brand",
  } as never);
  hintCount++;
}

// ---- 建物名と同名の法人がその場所に登記（houjin-buildings.mjs。国税庁法人番号データ。推定・未検証）----
type HoujinHit = { cid: string; name: string; company: string; corporate_number: string; role: string; role_label: string; note: string; source_url: string; lng: number; lat: number };
for (const t of read<{ buildings: HoujinHit[] }>("data/ingest/houjin/relations.json", { buildings: [] }).buildings) {
  const lc = localCentroid.get(t.cid);
  const h = (hints[t.cid] ??= { building_label: t.name, wikidata_item: "", lng: lc?.[0] ?? t.lng, lat: lc?.[1] ?? t.lat, items: [] });
  const items = h.items as { key: string; company: string; flags: string[]; source: string }[];
  const same = items.find((x) => x.company === t.company);
  if (same) {
    if (!same.flags.includes("同名の法人がこの場所に登記")) same.flags.push("同名の法人がこの場所に登記");
    continue;
  }
  items.push({
    key: `${t.role}|houjin:${t.corporate_number}`,
    role: t.role,
    role_label: t.role_label,
    company: t.company,
    company_wikidata: `houjin:${t.corporate_number}`,
    valid_from: null,
    valid_to: null,
    reference_urls: [t.source_url],
    flags: [t.note],
    source: "houjin",
  } as never);
  hintCount++;
}

// ---- 国・都道府県・市区町村の建物の設置者（2026-12-31。scripts/ingest/public-facilities.ts。国土数値情報 CC BY 4.0・建物名）----
type PubFac = { cid: string; name: string; body: string; note: string; url: string; lng: number; lat: number; by: string };
{
  let added = 0, replaced = 0, otherName = 0;
  // open-lists.json は自治体オープンデータの公共施設・公営住宅の一覧（2027-01-01。scripts/public-facilities/open-lists-pick.mjs）
  const pubLists = ["relations", "open-lists", "names2", "names3"].flatMap((f) => read<{ buildings: PubFac[] }>(`data/ingest/public-facilities/${f}.json`, { buildings: [] }).buildings);
  for (const t of pubLists) {
    const lc = localCentroid.get(t.cid);
    // 位置だけで合わせたもので、その建物がすでに別の名前で登録されていれば付けない（民間ビルに入っている役所の窓口など）
    const old = hints[t.cid]?.building_label;
    if (old && t.by.endsWith("位置") && nameSimilarity(old, t.name) < 0.5) { otherName++; if (otherName <= 25) console.log("別の名前", old, "/", t.name); continue; }
    const h = (hints[t.cid] ??= { building_label: t.name, wikidata_item: "", lng: lc?.[0] ?? t.lng, lat: lc?.[1] ?? t.lat, items: [] });
    const items = h.items as { role: string; role_label: string; company: string; flags: string[]; reference_urls: string[] }[];
    // 途中で切れた「国立大学法人」「○○大学教育学部」や、「県立」なのに市になっている設置者は、こちらに置き換える
    const univ = t.body.startsWith("国立大学法人") ? t.body.slice(6) : null;
    const pref = t.by === "建物名" && /[都道府県]$/.test(t.body) && /[都道府県][立営]/.test(t.name);
    const kept = items.filter((x) => !(x.role === "other" && x.role_label === "設置者" && x.company !== t.body && ((univ && (x.company === "国立大学法人" || x.company.startsWith(univ))) || (pref && /[市区町村]$/.test(x.company)))));
    replaced += items.length - kept.length;
    hintCount -= items.length - kept.length;
    h.items = kept as never;
    if (kept.some((x) => x.company === t.body && ["other", "owner", "operator"].includes(x.role) && (x.role !== "other" || x.role_label === "設置者"))) continue;
    if (t.by === "建物名" && kept.some((x) => x.role === "other" && x.role_label === "設置者")) continue; // すでに設置者があれば、名前からの判定は足さない
    (h.items as unknown[]).push({
      key: `other|jw:${t.body}`, role: "other", role_label: "設置者", company: t.body, company_wikidata: `jw:${t.body}`,
      valid_from: null, valid_to: null, reference_urls: [t.url], flags: [t.note], source: t.by === "建物名" ? "osm" : "official_site",
    });
    hintCount++;
    added++;
  }
  console.log({ public_facilities_added: added, establisher_replaced: replaced, other_name_skipped: otherName });
}

// ---- 公式サイトの物件一覧（crawl-portfolios.ts で自動取得・未検証）----
// 地図の建物と照合できたものだけ。REIT は「所有」、それ以外の会社は「公式物件一覧に掲載」として載せる。
// 同じ建物・同じ会社が Wikidata にもあれば「Wikidataと一致」を付ける（相互確認の目安）。
type PfCand = {
  company_qid: string; company: string; kind: "reit" | "real_estate"; property_name: string; source_url: string;
  osm_cid: string | null; lng: number | null; lat: number | null; review_flags: string[];
  /** REIT の所有形態・建物の持分（公式サイトの記載のまま。出資比率ではない） */
  ownership?: { building: string | null; land: string | null; building_share_pct: number | null; share_text: string | null } | null;
};
// 汎用の巡回（crawl-portfolios.ts）＋ 大手J-REITの会社ごとの読み取り（reit-portfolios.ts）
const pfAll = [
  ...read<{ candidates: PfCand[] }>("data/ingest/portfolio/relationship-candidates.json", { candidates: [] }).candidates,
  ...read<{ candidates: PfCand[] }>("data/ingest/portfolio/reit-official.json", { candidates: [] }).candidates,
  // 名前で照合できなかった物件を、所在地の住所検索の位置で載せたもの（reit-locate.ts。2026-12-03）
  ...read<{ candidates: PfCand[] }>("data/ingest/portfolio/reit-located.json", { candidates: [] }).candidates,
];
for (const c of pfAll) {
  if (!c.osm_cid) continue;
  const cid = c.osm_cid;
  const lc = localCentroid.get(cid);
  const h = (hints[cid] ??= {
    building_label: c.property_name,
    wikidata_item: "",
    lng: lc?.[0] ?? c.lng,
    lat: lc?.[1] ?? c.lat,
    items: [],
  });
  const role = c.kind === "reit" ? "owner" : "other";
  const key = `${role}|${c.company_qid}`;
  const items = h.items as { key: string; company_wikidata: string; flags: string[]; reference_urls: string[]; source: string }[];
  const fromWd = items.some((x) => x.company_wikidata === c.company_qid && x.source === "wikidata");
  const existing = items.find((x) => x.key === key);
  if (existing) {
    if (!existing.reference_urls.includes(c.source_url)) existing.reference_urls.push(c.source_url);
    if (!existing.flags.includes("公式サイトの物件一覧にも掲載")) existing.flags.push("公式サイトの物件一覧にも掲載");
    if (c.ownership && !(existing as { ownership?: unknown }).ownership) (existing as { ownership?: unknown }).ownership = { ...c.ownership, source_url: c.source_url };
    continue;
  }
  items.push({
    key,
    role,
    role_label: c.kind === "reit" ? "所有（REIT）" : "公式物件一覧に掲載",
    company: c.company,
    company_wikidata: c.company_qid,
    valid_from: null,
    valid_to: null,
    reference_urls: [c.source_url],
    flags: [...c.review_flags, ...(fromWd ? ["Wikidataと一致"] : [])],
    source: "official_site",
    ...(c.ownership ? { ownership: { ...c.ownership, source_url: c.source_url } } : {}),
  } as never);
  hintCount++;
}
// 誤りと確かめた会社を外す（data/curated/relation-exclusions.json）。個別調査の正しい会社が、同じ名前の誤った行にまとめられないよう、調査を足す前に外す
const exclusions = read<{ exclusions: RelationExclusion[] }>("data/curated/relation-exclusions.json", { exclusions: [] }).exclusions;
{
  const n = applyRelationExclusions(hints, exclusions.filter((x) => !x.late));
  hintCount -= n;
  console.log({ excluded_relations: n });
}
// ---- 重点エリアの個別調査（data/focus/research.json。Web の公開資料を1棟ずつ調べた結果・未検証）----
// 出典URLのない関係は載せない。「調べたが不明」は unknown として調査ファイルに残し、地図には出さない
type Research = {
  name: string;
  checked_at: string;
  /** share_pct は出典に書かれた建物の所有割合（区分所有・共有持分）。出資比率ではない。補完・調整はしない */
  relations: { role: string; company: string; source_url: string; note?: string; share_pct?: number; ownership?: string; /** 関わっていた期間（出典にある時だけ。"2026-04" の形） */ valid_from?: string; valid_to?: string }[];
};
const RESEARCH_LABEL: Record<string, string> = { developer: "開発・建築主", owner: "所有者", operator: "運営", property_manager: "管理会社", general_contractor: "施工", designer: "設計" };
// 位置は重点エリアの一覧（data/focus/<area>.json）から
const focusPos = new Map<string, [number, number]>();
// 都県全域の一覧（tokyo・関東6県）も含める。含めないと、マンション照合で足した建物の多くが「位置不明」になり、地図のピンが出ない
for (const f of ["tokyo-station", "roppongi-toranomon", "shibuya", "shinjuku", "shinagawa", "nagasaki", "numazu", "tokyo", "kanagawa", "saitama", "chiba", "ibaraki", "tochigi", "gunma"]) for (const r of read<{ rows: { cid: string; lng: number; lat: number }[] }>(`data/focus/${f}.json`, { rows: [] }).rows) focusPos.set(r.cid, [r.lng, r.lat]);
// 入居（本店・支店・店舗）は大きいので research.json とは別のファイル（data/focus/tenants/*.json：{ cid: { name, lng, lat, relations } }。2026-12-07）
const tenantFiles: [string, Research & { lng?: number; lat?: number }][] = [];
for (const f of existsSync(join(ROOT, "data/focus/tenants")) ? readdirSync(join(ROOT, "data/focus/tenants")).filter((f) => f.endsWith(".json")) : [])
  for (const [cid, r] of Object.entries(read<Record<string, Research & { lng?: number; lat?: number }>>(`data/focus/tenants/${f}`, {}))) tenantFiles.push([cid, { ...r, checked_at: r.checked_at ?? "2026-12-07" }]);
for (const [cid, r] of [...Object.entries(read<{ buildings: Record<string, Research & { lng?: number; lat?: number }> }>("data/focus/research.json", { buildings: {} }).buildings), ...tenantFiles]) {
  const lc = localCentroid.get(cid) ?? focusPos.get(cid) ?? (r.lng != null && r.lat != null ? ([r.lng, r.lat] as [number, number]) : undefined);
  const h = (hints[cid] ??= { building_label: r.name, wikidata_item: "", lng: lc?.[0] ?? null, lat: lc?.[1] ?? null, items: [] });
  // 位置のない建物は、調査・入居のファイルの位置で埋める（位置なしの地域ファイル x.json が Pages の上限 25MB を超えたため。2026-12-07）
  if (h.lng == null && lc) (h.lng = lc[0]), (h.lat = lc[1]);
  const items = h.items as { key: string; role: string; company: string; flags: string[]; reference_urls: string[]; source: string }[];
  for (const rel0 of r.relations) {
    if (!rel0.source_url || !RESEARCH_LABEL[rel0.role]) continue;
    if (isExcludedRelation(cid, { role: rel0.role, company: rel0.company, source: "research", reference_urls: [rel0.source_url] }, exclusions)) continue;
    // 法人番号の本店所在地から付けた「入居（本店）」、OSM の店舗・支店の点から付けた「入居（支店・店舗）」は運営ではなく入居。
    // 役割を tenant にして色分け（所有・開発・運営）に使わない（2026-12-06）
    const hq = rel0.role === "operator" && /^入居（[^）]+）/.test(rel0.note ?? "");
    const rel = hq ? { ...rel0, role: "tenant" } : rel0;
    const same = items.find((x) => x.role === rel.role && x.company.replace(/株式会社|\s/g, "") === rel.company.replace(/株式会社|\s/g, ""));
    if (same) {
      if (!same.reference_urls.includes(rel.source_url)) same.reference_urls.push(rel.source_url);
      if (!same.flags.includes("個別調査でも確認")) same.flags.push("個別調査でも確認");
      continue;
    }
    items.push({
      key: `${rel.role}|research:${rel.company}`,
      role: rel.role,
      role_label: hq ? /^入居（[^）]+）/.exec(rel0.note!)![0] : RESEARCH_LABEL[rel.role],
      company: rel.company,
      company_wikidata: `research:${rel.company}`,
      valid_from: rel.valid_from ?? null,
      valid_to: rel.valid_to ?? null,
      reference_urls: [rel.source_url],
      // 入居は件数が多いので、前置きを省いて短くする（地域ファイルの大きさのため）
      flags: [hq ? rel.note! : `個別調査（${r.checked_at}、公開資料から。人の確認前）${rel.note ? `：${rel.note}` : ""}`],
      source: "research",
      ...(rel.share_pct != null || rel.ownership
        ? { ownership: { building: rel.ownership ?? null, land: null, building_share_pct: rel.share_pct ?? null, share_text: rel.note ?? null, source_url: rel.source_url } }
        : {}),
    } as never);
    hintCount++;
  }
}

// 利用規約上公開できない（または未確認の）サイトを出典とする関係は配信しない（調査記録には残す）
{
  const withheld = Object.keys(read<{ domains: Record<string, string> }>("data/sources/withheld-domains.json", { domains: {} }).domains);
  let dropped = 0, stripped = 0;
  for (const [cid, h] of Object.entries(hints)) {
    const items = h.items as { reference_urls: string[]; ownership?: { source_url: string } }[];
    h.items = items.filter((i) => {
      const before = i.reference_urls.length;
      i.reference_urls = i.reference_urls.filter((u) => !isWithheldUrl(u, withheld));
      if (before && !i.reference_urls.length) return dropped++, false;
      stripped += before - i.reference_urls.length;
      if (i.ownership && isWithheldUrl(i.ownership.source_url, withheld)) i.ownership.source_url = i.reference_urls[0];
      return true;
    }) as never;
    if (!h.items.length) delete hints[cid];
  }
  hintCount -= dropped;
  console.log({ withheld_relations: dropped, withheld_urls_on_kept: stripped });
}

// 「指定管理者：○○」は会社名の前置きを外す。法人の種類だけ（「公益財団法人指定管理者」）や施設名＋指定管理者のように会社名が読めないものは、関係から外す（2026-12-09 利用者指示。全部の役割が対象）
{
  let fixed = 0, dropped = 0;
  for (const h of Object.values(hints)) {
    const items = h.items as { key: string; role: string; company: string; company_wikidata: string; flags: string[] }[];
    h.items = items.filter((it) => {
      if (!it.company.includes("指定管理者")) return true;
      const m = /^指定管理者[\s　:：]*(.+)$/.exec(it.company.normalize("NFKC").trim());
      const name = m?.[1]?.trim();
      if (name && !/^(グループ|\d)/.test(name) && !name.includes("指定管理者")) {
        it.flags.unshift(`原文：${it.company}`);
        it.company = name;
        it.company_wikidata = `research:${name}`;
        it.key = `${it.role}|${it.company_wikidata}`;
        fixed++;
        return true;
      }
      dropped++;
      return false;
    }) as never;
  }
  console.log({ shitei_fixed: fixed, shitei_dropped: dropped });
}

// 取り込みのときに「・」で切れた会社名をつなぎ直す（2026-12-30。data/curated/company-name-joins.json）
{
  const index = indexJoins(read<{ joins: NameJoin[] }>("data/curated/company-name-joins.json", { joins: [] }).joins);
  let n = 0;
  for (const h of Object.values(hints)) {
    const r = joinSplitNames(h.items as { key: string; role: string; company: string; company_wikidata: string; flags: string[]; reference_urls: string[] }[], index);
    h.items = r.items as never;
    n += r.joined;
  }
  console.log({ names_joined: n });
}

// 「発注者:◯◯」などの見出しを会社名から外す（2026-12-30。src/domain/companyClean.ts の stripLabels）。原文は注記に残す
{
  let fixed = 0, dropped = 0;
  for (const h of Object.values(hints)) {
    const items = h.items as { key: string; role: string; company: string; company_wikidata: string; flags: string[]; reference_urls: string[] }[];
    if (!items.some((i) => /[:：]|稼働率|敷金|<!--|-->|執行役|知事|[市区町村]長|大学長|理事長|機構長|本部長|支部長|シニアフェロー|新築工事|建設工事|発注者=/.test(i.company))) continue;
    const out: typeof items = [];
    for (const it of items) {
      const names = it.flags.includes("利用者の指摘で修正") ? null : stripLabels(it.company);
      if (!names) { out.push(it); continue; }
      if (names.length) fixed++;
      else dropped++;
      for (const c of names) {
        if (items.some((x) => x !== it && x.role === it.role && x.company === c)) continue;
        out.push({ ...it, key: `${it.role}|research:${c}`, company: c, company_wikidata: `research:${c}`, flags: [stripTitle(it.company) ? "役職と個人名を外した" : `原文：${it.company}`, ...it.flags] });
      }
    }
    h.items = out as never;
  }
  console.log({ label_fixed: fixed, label_dropped: dropped });
}

// 共同企業体（JV）は構成会社ごとに1行にし、JV であることを注記する（2026-12-08 利用者指示）。構成会社が読み取れないものはそのまま
{
  const norm = (n: string) => n.normalize("NFKC").replace(/株式会社|有限会社|\(株\)|\(有\)|\s/g, "");
  const known = new Set<string>();
  for (const h of Object.values(hints)) for (const i of h.items as { company: string; flags: string[] }[]) if (!isJvName(i.company) && !/[・、／/]/.test(i.company) && !i.flags.some((x) => /^(?:入居（(?:本店|保育施設|介護の事業所|医療機関|福祉の事業所)）|運営)：?.*(?:施設名と建物名が同じため対応|と市区町村・位置で対応|建物は住所の位置・階数・高さからの推定|会社名と建物名・位置で対応|同じ市区町村で同じ名前の建物が1つだけ|建物は住所の位置と種類からの推定)/.test(x))) known.add(norm(i.company));
  let jvSplit = 0, jvKept = 0;
  for (const h of Object.values(hints)) {
    const items = h.items as { key: string; role: string; company: string; company_wikidata: string; flags: string[]; reference_urls: string[] }[];
    const out: typeof items = [];
    const add = (it: (typeof items)[number]) => {
      const same = out.find((x) => x.role === it.role && norm(x.company) === norm(it.company));
      if (same) {
        for (const u of it.reference_urls) if (!same.reference_urls.includes(u)) same.reference_urls.push(u);
        for (const f of it.flags) if (!same.flags.includes(f)) same.flags.push(f);
      } else out.push(it);
    };
    for (const it of items) {
      const jv = isJvName(it.company);
      const parts = jv ? splitJv(it.company, known) : splitMulti(it.company, known);
      if (!parts) {
        if (jv) jvKept++;
        add(it);
        continue;
      }
      jvSplit++;
      for (const c of parts) add({ ...it, key: `${it.role}|research:${c}`, company: c, company_wikidata: `research:${c}`, flags: [jv ? `JV（${it.company}）の構成会社` : `共同（原文：${it.company}）`, ...it.flags] });
    }
    h.items = out as never;
  }
  console.log({ jv_split: jvSplit, jv_kept_unsplit: jvKept });
}

// 「国立大学法人」など法人の種類だけの会社名は、建物名の大学名から正式名に直す。分からないものは出さない（2027-01-01。大学名→設置者は文部科学省「全国大学一覧」）
{
  const uni = read<Record<string, string>>("data/curated/univ-owner.json", {});
  const keys = Object.keys(uni).sort((x, y) => y.length - x.length);
  const BARE = /^(?:(?:国立|公立)大学法人|学校法人|医療法人(?:社団|財団)?|社会福祉法人|宗教法人|(?:公益|一般)(?:財団|社団)法人|独立行政法人|株式会社|有限会社|(?:県営|市営|町営|都営)(?:住宅|団地))$/;
  let fixed = 0, dropped = 0;
  for (const h of Object.values(hints)) {
    const items = h.items as { key: string; role: string; company: string; company_wikidata: string; flags: string[] }[];
    if (!items.some((i) => BARE.test(i.company.trim()))) continue;
    const name = String(h.building_label ?? "").normalize("NFKC").replace(/\s/g, "");
    const u = keys.find((k) => name.includes(k));
    h.items = items.flatMap((i) => {
      if (!BARE.test(i.company.trim())) return [i];
      const c = u && /大学法人|学校法人/.test(i.company) && uni[u].startsWith(i.company.trim()) ? uni[u] : null;
      if (!c || items.some((x) => x !== i && x.role === i.role && x.company === c)) { dropped++; return []; }
      fixed++;
      return [{ ...i, key: `${i.role}|research:${c}`, company: c, company_wikidata: `research:${c}`, flags: [`原文：${i.company}`, ...i.flags] }];
    }) as never;
  }
  console.log({ bare_type_fixed: fixed, bare_type_dropped: dropped });
}

// 企業名の候補の掃除（2026-12-09 利用者指示：2社連結・変な文字・「など」・事業部付き・共同体は候補に出さない。基準は src/domain/companyClean.ts）
// 利用者・管理者が直したもの（利用者の指摘で修正）は触らない。JV は構成会社に分け、JV名は注記に残す
{
  const cnt = new Map<string, number>();
  for (const h of Object.values(hints)) for (const i of h.items as { company: string; flags: string[] }[]) if (!i.flags.some((x) => /^(?:入居（(?:本店|保育施設|介護の事業所|医療機関|福祉の事業所)）|運営)：?.*(?:施設名と建物名が同じため対応|と市区町村・位置で対応|建物は住所の位置・階数・高さからの推定|会社名と建物名・位置で対応|同じ市区町村で同じ名前の建物が1つだけ|建物は住所の位置と種類からの推定)/.test(x))) cnt.set(i.company, (cnt.get(i.company) ?? 0) + 1); // 推定の入居（office-hq.json）は小さな会社が多く、「サンヨープレジャー」を「サンヨー」「プレジャー」に分けてしまうので数えない（2027-01-02）
  const known = buildKnown([...cnt].filter(([, c]) => c >= 2).map(([n]) => n));
  const solid = new Set([...cnt].filter(([, c]) => c >= 5).map(([n]) => n.normalize("NFKC").replace(/株式会社|有限会社|\s/g, "")));
  const nk2 = (n: string) => n.normalize("NFKC").replace(/株式会社|有限会社|\(株\)|\(有\)|\s/g, "");
  const stat: Record<string, number> = {};
  for (const h of Object.values(hints)) {
    const items = h.items as { key: string; role: string; company: string; company_wikidata: string; flags: string[]; reference_urls: string[] }[];
    const out: typeof items = [];
    const add = (it: (typeof items)[number]) => {
      const same = out.find((x) => x.role === it.role && nk2(x.company) === nk2(it.company));
      if (same) {
        for (const u of it.reference_urls) if (!same.reference_urls.includes(u)) same.reference_urls.push(u);
        for (const f of it.flags) if (!same.flags.includes(f)) same.flags.push(f);
      } else out.push(it);
    };
    for (const it of items) {
      if (it.flags.includes("利用者の指摘で修正")) { add(it); continue; }
      const r = cleanCompany(it.company, known, solid);
      stat[r.kind] = (stat[r.kind] ?? 0) + 1;
      if (r.kind === "junk" || r.kind === "address") continue;
      if (r.kind === "ok" || !r.names.length) { add(it); continue; }
      for (const c of r.names) add({ ...it, key: `${it.role}|research:${c}`, company: c, company_wikidata: `research:${c}`, flags: [r.kind === "jv" ? `JV（${it.company}）の構成会社` : `原文：${it.company}`, ...it.flags] });
    }
    h.items = out as never;
  }
  console.log({ company_name_clean: stat });
}

{
  const n = applyRelationExclusions(hints, exclusions.filter((x) => x.late));
  hintCount -= n;
  console.log({ excluded_relations_late: n });
}

// 吸収合併で消えた会社は、合併先の会社として「旧：○○」と書く（2026-12-08 利用者指示：TAKリアルティは竹中工務店に。説明は詳細欄に）
{
  const FORMER: Record<string, { to: string; note: string; urls: string[] }> = {
    TAKリアルティ: {
      to: "竹中工務店",
      note: "旧：TAKリアルティ（竹中工務店の子会社でオフィスビル賃貸・マンション建設・販売を手がけ、2010年4月に竹中工務店へ吸収合併。社名の変遷：1951年 東京貿易会館 → 1984年 竹中不動産 → 2001年 竹中リアルティ → 2004年 TAKリアルティ）",
      urls: ["https://kotobank.jp/word/tak%E3%82%8A%E3%81%82%E3%82%8B%E3%81%A6%E3%81%84-1453172", "https://ja.wikipedia.org/wiki/%E7%AB%B9%E4%B8%AD%E5%B7%A5%E5%8B%99%E5%BA%97"],
    },
  };
  const nk = (n: string) => n.normalize("NFKC").replace(/株式会社|\s/g, "");
  const toWd = new Map<string, string>();
  for (const h of Object.values(hints)) for (const i of h.items as { company: string; company_wikidata: string }[]) if (!i.company_wikidata.startsWith("research:") && !toWd.has(i.company)) toWd.set(i.company, i.company_wikidata);
  let n = 0;
  for (const h of Object.values(hints)) {
    const items = h.items as { key: string; role: string; company: string; company_wikidata: string; flags: string[]; reference_urls: string[] }[];
    for (const it of items) {
      const f = FORMER[nk(it.company)];
      if (!f) continue;
      it.company = f.to;
      it.company_wikidata = toWd.get(f.to) ?? `research:${f.to}`;
      it.key = `${it.role}|${it.company_wikidata}`;
      if (!it.flags.includes(f.note)) it.flags.unshift(f.note);
      for (const u of f.urls) if (!it.reference_urls.includes(u)) it.reference_urls.push(u);
      n++;
    }
  }
  console.log({ former_company_renamed: n });
}

// 計画中・工事中の建物の事業者・設計・施工を、参考情報（hints）に入れる（cid "planned/<id>"）。色・凡例・カードの会社欄・検索が通常の建物と同じ仕組みで出る
{
  const src = read<{ buildings: PlannedBuilding[] }>("data/curated/planned-buildings.json", { buildings: [] });
  const pe = plannedHintEntries(src.buildings);
  Object.assign(hints, pe);
  console.log({ planned_hints: Object.keys(pe).length });
}

// 同じ建物の別ポリゴン（名前が同じで辺を共有。scripts/groups/build-groups.ts が data/curated/building-groups.json に作る）に、
// 形を分けた棟へ、元の建物に付いていた会社を移す
applySplitTakes(hints as never, splits);
// 建物名に残った「&#039;」「&amp;」を元の文字に戻す（2027-01-01）
for (const h of Object.values(hints)) if (/&(?:#0?39|amp|quot);/.test(h.building_label ?? "")) h.building_label = h.building_label!.replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
// 違う棟に付いていた情報を、正しい棟へ移す（一覧は scripts/focus/reit-web-place.mjs が作る。2027-01-01）
console.log({ building_moves: applyBuildingMoves(hints as never, ["building-moves", "building-moves-height"].flatMap((f) => read<{ moves: BuildingMove[] }>(`data/curated/${f}.json`, { moves: [] }).moves)) });
// 情報のある部分の会社を出す。情報のない部分だけに入れる（既にあるものは変えない）。元データは変えない
{
  const g = read<{ groups: BuildingGroup[] }>("data/curated/building-groups.json", { groups: [] });
  const r = applyBuildingGroups(hints as never, g.groups);
  console.log({ building_groups: g.groups.length, group_filled_buildings: r.filled, group_conflicts: r.conflicts });
}

// 位置を「建物の中の点」にそろえる（scripts/hints/fill-places.ts が地図の形から取ったもの）。元は住所・百科事典の座標のことがあり、
// 14,378棟が30m以上ずれて、Googleマップのリンクや目印が違う建物を指していた（2026-12-22 利用者の指摘）
{
  const places = read<Record<string, [number, number]>>("data/curated/building-places.json", {});
  // 形を分けた棟は、分けたあとの形の中の点にする
  for (const s of splits.parts) places[s.cid] = insidePoint([s.geometry]) as [number, number];
  let placed = 0;
  for (const [cid, h] of Object.entries(hints)) if (places[cid]) ([h.lng, h.lat] = places[cid]), placed++;
  console.log({ placed_inside_building: placed, without_position: Object.values(hints).filter((h) => h.lng == null).length });
}

// 会社の売上高（並び順専用の概算。jawiki-revenue.ts で取得）
const size = read<{ companies: Record<string, { revenue_jpy: number }> }>("data/ingest/company-size.json", { companies: {} }).companies;
const company_revenue = Object.fromEntries(Object.entries(size).map(([q, v]) => [q, Math.round(v.revenue_jpy / 1e6)])); // 百万円単位
const hintsFile = { generated_at: new Date().toISOString(), status: "unverified", source: "Wikidata (CC0 1.0) / 各社公式サイトの物件一覧（自動取得）", company_revenue_million_jpy: company_revenue, company_real_estate: Object.keys(read<{ real_estate: Record<string, string> }>("data/ingest/company-industry.json", { real_estate: {} }).real_estate), buildings: hints };
// 建物ごとの区分（分譲・賃貸・オフィス）。hints とは別の小さなファイルに分ける（scripts/lib/tenure.ts）
{
  const codes = buildTenure(hints as never);
  write("public/data/tenure.json", { note: "s分譲 c賃貸 o オフィス。大文字は建物名のブランドからの推定", codes });
  console.log({ tenure: Object.keys(codes).length });
}
// 全件（取込スクリプトが会社IDの対応に使う。配信しない）
write("data/ingest/hints-full.json", hintsFile);
// 配信用：軽い索引 ＋ 地域ごとの詳細（0.25度格子）
rmSync(join(ROOT, "public/data/hints"), { recursive: true, force: true });
rmSync(join(ROOT, "public/data/hints.json"), { force: true });
const split = splitHints(hintsFile as HintsFile);
write("public/data/hints/index.json", split.index);
// 会社が分からない理由：調べて見つからなかった記録だけ（まだ調べていないものは入れない。src/domain/unknownReasons.ts。2026-12-31）
{
  const src = read<{ buildings: Record<string, Parameters<typeof searchedOf>[0]> }>("data/focus/research.json", { buildings: {} }).buildings;
  const rows = Object.entries(src).flatMap(([cid, r]) => ((v) => (v ? [[cid, v]] : []))(searchedOf(r)));
  write("public/data/unknown-reasons.json", { buildings: Object.fromEntries(rows) });
  console.log({ unknown_reasons: rows.length });
}
for (const [key, reg] of split.regions) write(`public/data/hints/r/${key}.json`, reg);
// 詳細（出典URL・注意書き）のサーバー用の置き場所。直接は開けず、/api/detail が件数を確かめてから1棟分だけ返す（src/domain/hintBucket.ts。2026-12-17）
{
  rmSync(join(ROOT, "public/data/hd"), { recursive: true, force: true });
  const buckets = new Map<number, Record<string, unknown>>();
  for (const reg of split.regions.values())
    for (const [cid, b] of Object.entries(reg.buildings)) {
      const n = hintBucket(cid);
      let m = buckets.get(n);
      if (!m) buckets.set(n, (m = {}));
      m[cid] = b;
    }
  for (const [n, m] of buckets) write(`public/data/hd/${n}.json`, m);
  console.log({ hd_buckets: buckets.size });
}
// 起動を速くするため、索引も地域ごとに分けて配信する（見ている場所の周りから先に読む。src/data/hintShards.ts）
{
  const sh = shardHintsIndex(split.index);
  write("public/data/hints/ix/dict.json", sh.dict);
  for (const [key, s] of sh.shards) write(`public/data/hints/ix/${key}.json`, s);
}

// REIT の資産運用会社の株主構成（公式サイトの記載のまま。出典なし・範囲外の比率は配信しない）
const sponsorsSrc = read<ReitSponsorsFile>("data/curated/reit-sponsors.json", { reits: {} });
const sponsorsOut = Object.fromEntries(Object.entries(sponsorsSrc.reits).filter(([, s]) => isPublishableSponsor(s)));
write("public/data/reit-sponsors.json", { note: sponsorsSrc.note, reits: sponsorsOut });
console.log({ reit_sponsors: Object.keys(sponsorsOut).length, withheld: Object.keys(sponsorsSrc.reits).length - Object.keys(sponsorsOut).length });

// 会社名の補足（海外は国名、系列はグループ名）。出典のあるものだけ配信する
{
  const notes = read<{ companies: Record<string, { sources?: string[] }> }>("data/curated/company-notes.json", { companies: {} });
  const ok: Record<string, unknown> = Object.fromEntries(Object.entries(notes.companies).filter(([, n]) => (n.sources ?? []).some((u) => /^https?:\/\//.test(u))));
  // REIT のスポンサー（何系か）と詳細（data/curated/reit-profiles.json。2026-12-02 利用者が調べた内容＝確認済み）。
  // 会社名の補足に足し（手で書いた補足が優先）、一覧ページ用にそのまま配信する
  type Profile = { group?: string; country?: string; aliases?: string[]; sources?: string[] };
  const profiles = read<{ note?: string; reits: Record<string, Profile & Record<string, unknown>>; companies?: Record<string, Profile & Record<string, unknown>> }>("data/curated/reit-profiles.json", { reits: {} });
  for (const [name, p] of [...Object.entries(profiles.reits), ...Object.entries(profiles.companies ?? {})]) {
    if (ok[name] || !(p.group || p.country)) continue;
    ok[name] = { group: p.group, country: p.country, aliases: p.aliases, sources: p.sources ?? [] };
  }
  write("public/data/company-notes.json", { companies: ok });
  // 東証に上場している REIT の証券コード（data/curated/reit-codes.json。JPX の東証上場銘柄一覧から）も一覧ページ用に添える
  const codes = read<{ codes: Record<string, string>; source_url?: string; checked_at?: string }>("data/curated/reit-codes.json", { codes: {} });
  write("public/data/reit-profiles.json", { ...profiles, listed_codes: codes.codes, listed_codes_source: codes.source_url, listed_codes_checked_at: codes.checked_at });
  console.log({ company_notes: Object.keys(ok).length, reit_profiles: Object.keys(profiles.reits).length });
}

// マンション・オフィスビルのブランドの公式情報（data/curated/brand-profiles.json。公式サイト・IR・まとめ記事を調べた内容。2026-12-03）。
// 出典（http の URL）があるものだけ、ブランドの一覧ページ用に配信する
{
  const src = read<{ note?: string; brands: Record<string, { sources?: string[] }> }>("data/curated/brand-profiles.json", { brands: {} });
  const brands = Object.fromEntries(Object.entries(src.brands).filter(([, b]) => (b.sources ?? []).some((u) => /^https?:\/\//.test(u))));
  write("public/data/brand-profiles.json", { note: src.note, brands });
  console.log({ brand_profiles: Object.keys(brands).length });
}

// 計画中・工事中の建物（data/curated/planned-buildings.json。形を手で入れたもの）。replaced_by があるものは出さない
{
  const src = read<{ buildings: PlannedBuilding[] }>("data/curated/planned-buildings.json", { buildings: [] });
  const fc = plannedFeatureCollection(src.buildings);
  write("public/data/planned.json", fc);
  console.log({ planned_buildings: fc.features.length });
}

// 建設中・建設予定の場所（OpenStreetMap。scripts/focus/construction.ts が作る）
{
  const src = read<{ sites: ConstructionSite[] }>("data/curated/construction-sites.json", { sites: [] });
  const fc = constructionPublic(src.sites);
  write("public/data/construction.json", fc);
  console.log({ construction_sites: fc.features.length, construction_inside: Object.keys(fc.inside).length });
}

// 資料で確かめた建物名（建物の鍵 → 表示名）。画面の起動時に読み、利用者の修正より先に重ねる
{
  const nm = read<{ names: Record<string, { name: string }> }>("data/curated/name-overrides.json", { names: {} });
  write("public/data/name-overrides.json", { names: Object.fromEntries(Object.entries(nm.names).map(([k, v]) => [k, v.name])) });
}

// 豆知識（動画内の発言・未確認）。検査して配信する（scripts/trivia/build.ts）
console.log(buildTrivia(ROOT));

// 名前のない建物に、中にある施設（OSM の点）の名前を地域ごとに配信する（scripts/ingest/poi-names.ts の出力）
{
  const pn = read<{ buildings: Record<string, { lng: number; lat: number; pois: [string, string][] }> }>("data/ingest/osm/poi-names.json", { buildings: {} });
  rmSync(join(ROOT, "public/data/names"), { recursive: true, force: true });
  const byRegion = new Map<string, Record<string, [string, string][]>>();
  for (const [cid, b] of Object.entries(pn.buildings)) {
    const key = `${Math.floor(b.lat * 4)}_${Math.floor(b.lng * 4)}`;
    let m = byRegion.get(key);
    if (!m) byRegion.set(key, (m = {}));
    m[cid] = b.pois.slice(0, 5);
  }
  // 資料の物件名（位置から推定。scripts/ingest/extra-names.ts の出力）を先頭に足す
  const en = read<{ buildings: Record<string, { lng: number; lat: number; names: [string, string][] }> }>("data/ingest/osm/extra-names.json", { buildings: {} });
  for (const [cid, b] of Object.entries(en.buildings)) {
    const key = `${Math.floor(b.lat * 4)}_${Math.floor(b.lng * 4)}`;
    let m = byRegion.get(key);
    if (!m) byRegion.set(key, (m = {}));
    m[cid] = [...b.names.slice(0, 1), ...(m[cid] ?? [])].slice(0, 5);
  }
  console.log({ extra_named_buildings: Object.keys(en.buildings).length });
  // 名前のない建物の名前の手がかり：PLATEAU の建物名（scripts/tiles/plateau-attrs-merge.ts）・マンションナビの全国一覧（scripts/focus/navi-names.mjs）。2026-12-17
  {
    const pl = read<{ buildings: Record<string, { lng: number; lat: number; names: [string, string][] }> }>("data/ingest/osm/plateau-names.json", { buildings: {} }).buildings;
    const nv = read<{ buildings: Record<string, { name: string; lng?: number; lat?: number }> }>("data/ingest/name-inferred/navi-names.json", { buildings: {} }).buildings;
    const more: [string, number, number, [string, string]][] = [
      ...Object.entries(nv).filter(([, b]) => b.lng != null && b.lat != null).map(([cid, b]) => [cid, b.lng!, b.lat!, [b.name, "name:マンションナビ"]] as [string, number, number, [string, string]]),
      ...Object.entries(pl).map(([cid, b]) => [cid, b.lng, b.lat, b.names[0]] as [string, number, number, [string, string]]),
    ];
    let added = 0;
    for (const [cid, lng, lat, nm0] of more) {
      // 元データの空欄が「Null」と書かれているものは名前にしない。HTML の記号（&#039; など）は文字に戻す（2027-01-02）
      if (/^(?:null|none|undefined|nan)$/i.test(nm0[0].trim())) continue;
      const nm: [string, string] = [nm0[0].replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&"), nm0[1]];
      const key = `${Math.floor(lat * 4)}_${Math.floor(lng * 4)}`;
      let m = byRegion.get(key);
      if (!m) byRegion.set(key, (m = {}));
      if ((m[cid] ?? []).some(([, k]) => k.startsWith("name:"))) continue;
      m[cid] = [nm, ...(m[cid] ?? [])].slice(0, 5);
      added++;
    }
    console.log({ navi_plateau_names: added });
  }
  const h3 = read<{ buildings: Record<string, { lng: number; lat: number; names: [string, string][] }> }>("data/ingest/osm/houjin-names3.json", { buildings: {} });
  // マンション・アパートの名前（答え合わせ約96%。scripts/focus/mansion-name-judge.mjs。2027-01-02）
  // names5＝地番の地域のマンション名（国交省 位置参照情報。約98%）、hoiku-names＝保育施設の名前（ここdeサーチ。約96%）
  for (const f of ["houjin-names4", "houjin-names5", "hoiku-names", "pub-pos-names"]) h3.buildings = { ...read<typeof h3>(`data/ingest/osm/${f}.json`, { buildings: {} }).buildings, ...h3.buildings };
  // 本店の住所に書かれたビル名（国税庁 法人番号公表データ。号の位置から一番近い建物。scripts/ingest/houjin-names.ts。2026-12-21）
  // 地図に名前のある建物の一致は約7割なので、ほかの資料の名前がない建物にだけ、いちばん後ろの順で付ける
  {
    // 2026-12-22：近い建物が2つある住所も、広さ・階数・隣の住所などで見分ける版（scripts/ingest/houjin-match.ts）に差し替え
    const old = read<{ buildings: Record<string, { lng: number; lat: number; names: [string, string][] }> }>("data/ingest/osm/houjin-names2.json", { buildings: {} }).buildings;
    // 2027-01-02：階数・高さ・まわりの棟まで見て当てたもの（答え合わせ約97%。scripts/focus/office-tenant-judge.mjs --names）を優先する
    const hn = { ...old, ...h3.buildings };
    let added = 0;
    for (const [cid, b] of Object.entries(hn)) {
      const key = `${Math.floor(b.lat * 4)}_${Math.floor(b.lng * 4)}`;
      let m = byRegion.get(key);
      if (!m) byRegion.set(key, (m = {}));
      if ((m[cid] ?? []).some(([, k]) => k.startsWith("name:"))) continue;
      m[cid] = [[b.names[0][0], h3.buildings[cid] ? b.names[0][1] : "name:国税庁法人番号の本店所在地"] as [string, string], ...(m[cid] ?? [])].slice(0, 5);
      added++;
    }
    console.log({ houjin_names: added });
  }
  // 東京23区の高さ30m以上で名前のない建物の名前（地図の重なる建物・PLATEAU 2022年度・Wikidata から位置で推定。scripts/tall/tall-names.ts。2026-12-03）
  const tn = read<{ buildings: Record<string, { lng: number; lat: number; names: [string, string][] }> }>("data/ingest/osm/tall-names.json", { buildings: {} });
  for (const [cid, b] of Object.entries(tn.buildings)) {
    const key = `${Math.floor(b.lat * 4)}_${Math.floor(b.lng * 4)}`;
    let m = byRegion.get(key);
    if (!m) byRegion.set(key, (m = {}));
    if (!(m[cid] ?? []).some(([, k]) => k.startsWith("name:"))) m[cid] = [...b.names.slice(0, 1), ...(m[cid] ?? [])].slice(0, 5);
  }
  // 同じ建物の階数・完成年・設計者（Wikidata）。地域ごとに配信（src/domain/tallInfo.ts）
  {
    const ti = read<{ buildings: Record<string, { lng: number; lat: number }> }>("data/ingest/osm/tall-info.json", { buildings: {} });
    rmSync(join(ROOT, "public/data/tall"), { recursive: true, force: true });
    const by = new Map<string, Record<string, unknown>>();
    for (const [cid, b] of Object.entries(ti.buildings)) {
      const key = `${Math.floor(b.lat * 4)}_${Math.floor(b.lng * 4)}`;
      const { lng: _x, lat: _y, ...rest } = b as Record<string, unknown>;
      (by.get(key) ?? by.set(key, {}).get(key)!)[cid] = rest;
    }
    for (const [key, m] of by) write(`public/data/tall/r/${key}.json`, m);
    // 片方だけ一致（未確認）の名前の一覧（管理ページで確かめる。scripts/tall/unconfirmed.ts）
    const unconfirmed = writeUnconfirmed(ROOT);
    console.log({ tall_named: Object.keys(tn.buildings).length, tall_info: Object.keys(ti.buildings).length, tall_unconfirmed: unconfirmed });
  }
  // 工場の建物に、入っている工場の敷地の名前（scripts/ingest/factory-names.ts の出力。2026-12-02）
  const fn = read<{ buildings: Record<string, { lng: number; lat: number; names: [string, string][] }> }>("data/ingest/osm/factory-names.json", { buildings: {} });
  for (const [cid, b] of Object.entries(fn.buildings)) {
    const key = `${Math.floor(b.lat * 4)}_${Math.floor(b.lng * 4)}`;
    let m = byRegion.get(key);
    if (!m) byRegion.set(key, (m = {}));
    if (!m[cid]) m[cid] = b.names.slice(0, 1);
  }
  // 名前の分からない工場の位置（地図の🏭。地域ごと：[経度, 緯度]）
  {
    const fm = read<{ points: [number, number][] }>("data/ingest/osm/factory-marks.json", { points: [] });
    rmSync(join(ROOT, "public/data/marks"), { recursive: true, force: true });
    const marks = new Map<string, [number, number][]>();
    for (const [lng, lat] of fm.points) {
      const key = `${Math.floor(lat * 4)}_${Math.floor(lng * 4)}`;
      (marks.get(key) ?? marks.set(key, []).get(key)!).push([lng, lat]);
    }
    for (const [key, a] of marks) write(`public/data/marks/f/${key}.json`, a);
    console.log({ factory_named: Object.keys(fn.buildings).length, factory_marks: fm.points.length, factory_mark_regions: marks.size });
  }

  // 地図のラベル用の建物名（地域ごと：[経度, 緯度, 名前, 種類]。種類 0＝地図の元データの名前、1＝資料から推定した名前）
  // 会社の情報がある建物（hints）の名前と、資料の物件名（extra-names）。地図の元データの名前かどうかは全国の建物名の索引で見る
  {
    const idxFile = join(ROOT, "../re-corp-map-work/out/osm-name-index.json");
    const osmNamed = new Set<string>();
    if (existsSync(idxFile)) for (const list of Object.values(JSON.parse(readFileSync(idxFile, "utf8")) as Record<string, { cid: string }[]>)) for (const b of list) osmNamed.add(b.cid);
    const labels = new Map<string, [number, number, string, number][]>();
    const put = (cid: string, lng: number, lat: number, name: string) => {
      if (!name?.trim() || typeof lng !== "number" || typeof lat !== "number") return;
      const key = `${Math.floor(lat * 4)}_${Math.floor(lng * 4)}`;
      let a = labels.get(key);
      if (!a) labels.set(key, (a = []));
      a.push([+lng.toFixed(6), +lat.toFixed(6), name.trim(), osmNamed.size && osmNamed.has(cid) ? 0 : 1]);
    };
    const hi = read<{ buildings: Record<string, [string, unknown, number, number, unknown]> }>("public/data/hints/index.json", { buildings: {} });
    const seen = new Set<string>();
    for (const [cid, b] of Object.entries(hi.buildings)) {
      seen.add(cid);
      put(cid, b[2], b[3], b[0]);
    }
    for (const [cid, b] of Object.entries(en.buildings)) if (!seen.has(cid)) {
      seen.add(cid);
      put(cid, b.lng, b.lat, b.names[0][0]);
    }
    for (const [cid, b] of Object.entries(tn.buildings)) if (!seen.has(cid)) {
      seen.add(cid);
      put(cid, b.lng, b.lat, b.names[0][0]);
    }
    // 本店の住所のビル名（約97%のもの）。会社の情報があっても名前のない建物には出す。ほかの資料の名前があるときは出さない
    for (const [cid, b] of Object.entries(h3.buildings)) {
      if (hi.buildings[cid]?.[0] || en.buildings[cid] || tn.buildings[cid]) continue;
      const r = byRegion.get(`${Math.floor(b.lat * 4)}_${Math.floor(b.lng * 4)}`)?.[cid];
      if (r?.find(([, k]) => k.startsWith("name:"))?.[0] !== b.names[0][0]) continue;
      seen.add(cid);
      put(cid, b.lng, b.lat, b.names[0][0]);
    }
    // 同じ敷地の棟が並ぶので、工場の名前のラベルは地域ごと・名前ごとに1つだけ（棟はどれも押せて、カードに名前が出る）
    const factoryLabel = new Set<string>();
    for (const [cid, b] of Object.entries(fn.buildings)) {
      const k = `${Math.floor(b.lat * 4)}_${Math.floor(b.lng * 4)}|${b.names[0][0]}`;
      if (seen.has(cid) || factoryLabel.has(k)) continue;
      factoryLabel.add(k);
      put(cid, b.lng, b.lat, b.names[0][0]);
    }
    for (const [key, a] of labels) write(`public/data/names/l/${key}.json`, a);
    console.log({ label_regions: labels.size, labels: [...labels.values()].reduce((n, a) => n + a.length, 0) });
  }
  // 隣の棟へずれた疑いのある推定の名前を出さない（scripts/focus/dup-est-names.ts。2027-01-02）
  {
    const drop = read<{ buildings: Record<string, string> }>("data/ingest/osm/est-name-drop.json", { buildings: {} }).buildings;
    let n = 0;
    for (const m of byRegion.values()) for (const c of Object.keys(m)) if (drop[c] && m[c][0]?.[1].startsWith("name:")) (m[c] = m[c].slice(1)), n++, m[c].length || delete m[c];
    console.log({ dropped_shifted_names: n });
  }
  // HTML の記号（D&#039;クラディア など）を文字に戻す（2027-01-02）
  for (const m of byRegion.values()) for (const v of Object.values(m)) for (const x of v) if (x[0]?.includes("&")) x[0] = x[0].replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  for (const [key, m] of byRegion) write(`public/data/names/r/${key}.json`, m);
  console.log({ poi_named_buildings: Object.keys(pn.buildings).length, poi_regions: byRegion.size });
}

const real = bundle("real", "data/curated");
const demo = bundle("demo", "data/demo");
write("public/data/real/bundle.json", real);
write("public/data/demo/bundle.json", demo);
console.log({ candidates: features.length, real: real.stats, demo: demo.stats, hints: { buildings: Object.keys(hints).length, items: hintCount, regions: split.regions.size } });

// 件数の推移（docs/データ件数の推移.md）を今日の分として記録する。同じ日は上書き。夜の自動更新だけに任せると、手で公開した日が抜ける（2026-12-31）
try {
  execFileSync(process.execPath, [join(import.meta.dirname, "stats/daily.mjs")], { stdio: "ignore" });
} catch (e) {
  console.warn("件数の推移を記録できませんでした", String(e).slice(0, 200));
}
