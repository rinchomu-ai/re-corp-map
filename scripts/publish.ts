/**
 * 公開データの生成（公開ゲートを通過したものだけを public/data に書き出す）
 *
 *   public/data/candidates.geojson  建物候補レイヤー（描画用の最小プロパティのみ）
 *   public/data/real/bundle.json    実データ：確認済み企業関係レイヤー
 *   public/data/demo/bundle.json    デモ：架空データ
 *   data/reports/withheld-*.json    公開差し止めの理由（非公開）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BuildingCandidate } from "./lib/candidate";
import { applyPublishGate, type BundleMode } from "../src/domain/publish";
import type { Building, BuildingImage, Company, Evidence, Facility, PublicBundle, Relationship } from "../src/domain/types";

const ROOT = join(import.meta.dirname, "..");
const read = <T>(p: string, fb: T): T => (existsSync(join(ROOT, p)) ? (JSON.parse(readFileSync(join(ROOT, p), "utf8")) as T) : fb);
const write = (p: string, v: unknown) => {
  mkdirSync(join(ROOT, p, ".."), { recursive: true });
  writeFileSync(join(ROOT, p), JSON.stringify(v) + "\n");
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
write("public/data/candidates.geojson", { type: "FeatureCollection", features });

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
    attributions: ["osm", "openfreemap"].map((k) => ({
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

const real = bundle("real", "data/curated");
const demo = bundle("demo", "data/demo");
write("public/data/real/bundle.json", real);
write("public/data/demo/bundle.json", demo);
console.log({ candidates: features.length, real: real.stats, demo: demo.stats });
