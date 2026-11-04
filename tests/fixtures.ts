import type { Building, Company, Evidence, Relationship } from "../src/domain/types";

const T = "2026-01-01T00:00:00Z";

export function building(id: string, over: Partial<Building> = {}): Building {
  return {
    building_id: id,
    name: `ビル${id}`,
    aliases: [],
    address: null,
    latitude: 35.66,
    longitude: 139.7,
    completion_year: null,
    completion_date: null,
    usage: null,
    height_m: null,
    above_ground_floors: null,
    below_ground_floors: null,
    facility_id: null,
    record_status: "published",
    candidate_refs: [{ source_dataset: "osm", source_feature_id: `way/${id}` }],
    identity_note: null,
    source_ids: [],
    relationship_review: { status: "not_started", completed_at: null, note: null },
    created_at: T,
    updated_at: T,
    ...over,
  };
}

export function company(id: string, color: string | null = "#123456", over: Partial<Company> = {}): Company {
  return {
    company_id: id,
    name: `会社${id}`,
    aliases: [],
    official_website: null,
    display_color: color ? { value: color, kind: "app_assigned", source_id: null } : null,
    company_category: [],
    record_status: "published",
    created_at: T,
    updated_at: T,
    ...over,
  };
}

let n = 0;
export function rel(building_id: string, company_id: string, role: Relationship["role"], over: Partial<Relationship> = {}): Relationship {
  n++;
  return {
    relationship_id: `r${n}`,
    building_id,
    company_id,
    role,
    role_detail: null,
    relationship_scope: "building",
    directness: "direct",
    stake_percentage: null,
    stake_subject: null,
    primary_designation: "undetermined",
    jv: null,
    valid_from: null,
    valid_to: null,
    as_of_date: null,
    source_ids: ["s1"],
    verification_status: "verified",
    extraction_method: "manual",
    reviewed_by: "reviewer",
    reviewed_at: T,
    notes: null,
    created_at: T,
    updated_at: T,
    ...over,
  };
}

export function evidence(id = "s1", over: Partial<Evidence> = {}): Evidence {
  return {
    source_id: id,
    source_title: "公式プレスリリース",
    publisher: "会社A",
    source_url: "https://example.com/press",
    source_type: "press_release",
    published_at: "2025-01-01",
    accessed_at: "2026-11-01",
    license_or_terms_note: null,
    supporting_excerpt_or_fact: "A社が運営すると記載",
    locator: "p.2",
    evidence_status: "verified",
    internal_review_note: null,
    ...over,
  };
}
