import { useMemo } from "react";
import type { CandidateCollection, CandidateFeature } from "./data/load";
import { centroidOfFeature } from "./data/load";
import {
  buildColorPlan,
  companyBuildingCounts,
  generalContractorCompanies,
  NEUTRAL_VERIFIED_COLOR,
  normalColorState,
  relationshipsByBuilding,
  FILTER_HIGHLIGHT_COLOR,
  type MapMode,
} from "./domain/logic";
import type { Building, Company, Evidence, PublicBundle, Relationship } from "./domain/types";
import type { Pin } from "./map/MapView";

export interface ViewModel {
  bundle: PublicBundle;
  candidates: CandidateCollection;
  featureByFid: Map<number, CandidateFeature>;
  buildingById: Map<string, Building>;
  buildingByFid: Map<number, Building>;
  fidsByBuilding: Map<string, number[]>;
  companyById: Map<string, Company>;
  evidenceById: Map<string, Evidence>;
  relsByBuilding: Map<string, Relationship[]>;
  companyCounts: Map<string, number>;
  gcCompanies: Company[];
  colorByFid: Map<number, string>;
  defaultColor: string;
  matchedFids: Set<number> | null;
  matchedBuildingIds: Set<string> | null;
  pins: Pin[];
}

export function useViewModel(
  bundle: PublicBundle | null,
  candidates: CandidateCollection | null,
  mode: MapMode,
  today: string,
): ViewModel | null {
  const base = useMemo(() => {
    if (!bundle || !candidates) return null;
    const featureByFid = new Map(candidates.features.map((f) => [f.properties.fid, f]));
    const fidByCandidate = new Map(candidates.features.map((f) => [f.properties.candidate_id, f.properties.fid]));
    const buildingById = new Map(bundle.buildings.map((b) => [b.building_id, b]));
    const buildingByFid = new Map<number, Building>();
    const fidsByBuilding = new Map<string, number[]>();
    for (const b of bundle.buildings) {
      const fids = b.candidate_refs
        .map((r) => fidByCandidate.get(`${r.source_dataset}:${r.source_feature_id}`))
        .filter((x): x is number => x !== undefined);
      fidsByBuilding.set(b.building_id, fids);
      for (const f of fids) buildingByFid.set(f, b);
    }
    return {
      bundle,
      candidates,
      featureByFid,
      buildingById,
      buildingByFid,
      fidsByBuilding,
      companyById: new Map(bundle.companies.map((c) => [c.company_id, c])),
      evidenceById: new Map(bundle.evidence.map((e) => [e.source_id, e])),
      relsByBuilding: relationshipsByBuilding(bundle.relationships),
      companyCounts: companyBuildingCounts(bundle.relationships, today),
      gcCompanies: generalContractorCompanies(bundle.companies, bundle.relationships),
    };
  }, [bundle, candidates, today]);

  return useMemo(() => {
    if (!base) return null;
    const plan = buildColorPlan(mode, base.bundle.buildings, base.bundle.relationships, base.bundle.companies, today);
    const colorByFid = new Map<number, string>();
    for (const [bid, color] of plan.colors) for (const fid of base.fidsByBuilding.get(bid) ?? []) colorByFid.set(fid, color);
    let matchedFids: Set<number> | null = null;
    if (plan.matched) {
      matchedFids = new Set();
      for (const bid of plan.matched) for (const fid of base.fidsByBuilding.get(bid) ?? []) matchedFids.add(fid);
    }
    const pins: Pin[] = [];
    for (const b of base.bundle.buildings) {
      const fid = base.fidsByBuilding.get(b.building_id)?.[0];
      if (fid === undefined) continue;
      const f = base.featureByFid.get(fid)!;
      const [lng, lat] = centroidOfFeature(f);
      if (plan.matched) {
        if (plan.matched.has(b.building_id))
          pins.push({ fid, lng, lat, label: b.name, color: FILTER_HIGHLIGHT_COLOR, kind: "match" });
        continue;
      }
      const st = normalColorState(b, base.relsByBuilding.get(b.building_id) ?? [], base.companyById, today);
      if (st.kind === "brand") {
        const c = base.companyById.get(st.companyId);
        pins.push({ fid, lng, lat, label: `${b.name}／運営: ${c?.name ?? ""}`, color: st.color, kind: "brand" });
      } else if (st.kind === "neutral_verified") {
        pins.push({ fid, lng, lat, label: b.name, color: NEUTRAL_VERIFIED_COLOR, kind: "neutral" });
      }
    }
    return {
      ...base,
      colorByFid,
      defaultColor: plan.candidateColor,
      matchedFids,
      matchedBuildingIds: plan.matched,
      pins,
    };
  }, [base, mode, today]);
}
