import { applyPublishGate } from "../domain/publish";
import { versioned } from "./dataVersion";
import type { PublicBundle } from "../domain/types";
import { insidePoint } from "../domain/insidePoint";

export type DataMode = "demo" | "real";

export interface CandidateFeature {
  type: "Feature";
  id: number;
  properties: {
    fid: number;
    candidate_id: string;
    name: string | null;
    address: string | null;
    height_m: number | null;
    levels: number | null;
    building?: string | null;
    coverage_status: string;
    dup: string | null;
    render_height: number;
    render_min_height: number;
    render_height_basis: string;
    src_ver: string;
  };
  geometry: { type: "Polygon"; coordinates: number[][][] } | { type: "MultiPolygon"; coordinates: number[][][][] };
}

export interface CandidateCollection {
  type: "FeatureCollection";
  features: CandidateFeature[];
}

const base = import.meta.env.BASE_URL;

export async function loadCandidates(): Promise<CandidateCollection> {
  const res = await fetch(versioned(`${base}data/candidates.geojson`));
  if (!res.ok) throw new Error(`建物候補データを読み込めません (${res.status})`);
  return res.json();
}

/**
 * 公開バンドルを読み込み、フロント側でも公開ゲートを再適用する（多重防御）。
 * 生成スクリプトの不備で未確認データが混入しても画面に出さない。
 */
export async function loadBundle(mode: DataMode): Promise<PublicBundle> {
  const res = await fetch(`${base}data/${mode}/bundle.json`);
  if (!res.ok) throw new Error(`公開データを読み込めません (${res.status})`);
  const b = (await res.json()) as PublicBundle;
  if (b.mode !== mode) throw new Error("データモードが一致しません");
  const g = applyPublishGate(b, mode);
  return { ...b, buildings: g.buildings, companies: g.companies, relationships: g.relationships, evidence: g.evidence };
}

/** 建物の代表点（形の中の点）。頂点の平均だと、細かい曲線のある側へ寄ったり建物の外に出たりするため（2026-12-22） */
export function centroidOfFeature(f: CandidateFeature): [number, number] {
  return insidePoint([f.geometry]) ?? (f.geometry.type === "Polygon" ? f.geometry.coordinates[0][0] : f.geometry.coordinates[0][0][0]) as [number, number];
}
