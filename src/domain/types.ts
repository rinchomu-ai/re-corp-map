/**
 * ドメインモデル（仕様書 §4 / 付録C.6）
 *
 * 方針:
 *  - 建物（Building）と企業関係（Relationship）は分離する。関係は建物レコードに埋め込まない。
 *  - 建物候補レイヤー（BuildingCandidate: 自動取得）と、
 *    確認済み企業関係レイヤー（Relationship + Evidence: 人手レビュー）を分離する。
 *  - 「不明（null）」と「該当なし」を型で区別する。数値の推測補完はしない。
 */

export type ISODate = string; // "2026-11-04"
export type ISODateTime = string; // "2026-11-04T09:00:00Z"

/** 建物・企業レコードの状態（§4.1） */
export type RecordStatus = "draft" | "under_review" | "published" | "archived";

/** 関係・出典の品質状態（§5.4） */
export type VerificationStatus = "draft" | "under_review" | "verified" | "stale" | "rejected";

export const ROLES = [
  "developer",
  "owner",
  "operator",
  "property_manager",
  "general_contractor",
  "designer",
  "investor",
  "other",
] as const;
export type Role = (typeof ROLES)[number];

/** 竣工後も事実として残る役割（施工・設計）。有効期間で「過去の関係」にしない */
export function isLastingRole(role: string): boolean {
  return role === "general_contractor" || role === "designer";
}

export const ROLE_LABELS: Record<Role, string> = {
  developer: "開発",
  owner: "所有",
  operator: "運営",
  property_manager: "管理",
  general_contractor: "施工",
  designer: "設計",
  investor: "投資・出資",
  other: "その他",
};

export const ROLE_LONG_LABELS: Record<Role, string> = {
  developer: "開発会社",
  owner: "所有者",
  operator: "運営会社",
  property_manager: "管理会社（PM）",
  general_contractor: "施工会社（ゼネコン）",
  designer: "設計会社（設計事務所）",
  investor: "投資家・出資者",
  other: "その他の関係",
};

export type RelationshipScope =
  | "building"
  | "land"
  | "facility"
  | "project"
  | "spc"
  | "fund"
  | "portfolio"
  | "unknown";

export const SCOPE_LABELS: Record<RelationshipScope, string> = {
  building: "建物",
  land: "土地",
  facility: "施設・街区全体",
  project: "事業・プロジェクト",
  spc: "SPC",
  fund: "ファンド",
  portfolio: "ポートフォリオ",
  unknown: "対象範囲不明",
};

export type Directness = "direct" | "indirect" | "unknown";

/** 主たる運営会社としての指定。根拠がなければ "undetermined"（§4.3） */
export type PrimaryDesignation = "primary" | "not_primary" | "undetermined";

/** 建物候補の企業関係カバレッジ（付録C.6） */
export type CoverageStatus =
  | "building_candidate"
  | "relationship_unverified"
  | "relationship_verified"
  | "needs_review";

/** 会社の表示色。公式ブランド色かアプリ内識別色かを必ず区別する（§2.2） */
export interface DisplayColor {
  value: string; // "#RRGGBB"
  kind: "official_verified" | "app_assigned";
  source_id: string | null; // official_verified の場合は必須
  note?: string;
}

export interface Building {
  building_id: string;
  name: string;
  aliases: string[];
  address: string | null;
  latitude: number;
  longitude: number;
  completion_year: number | null;
  completion_date: ISODate | null;
  usage: string | null;
  height_m: number | null;
  above_ground_floors: number | null;
  below_ground_floors: number | null;
  facility_id: string | null;
  record_status: RecordStatus;
  /** 建物候補（ソース地物）との対応。棟の同定根拠を残す */
  candidate_refs: CandidateRef[];
  /** 建物境界の判断根拠（§2.1 共有基壇等） */
  identity_note: string | null;
  source_ids: string[];
  /**
   * 企業関係の調査状況。「未確認」と「調査したが公開情報で確認できず」を区別する。
   * 「関係なし」を断定する状態は持たない。
   */
  relationship_review: {
    status: "not_started" | "in_progress" | "completed";
    completed_at: ISODate | null;
    note: string | null;
  };
  created_at: ISODateTime;
  updated_at: ISODateTime;
  /** デモ（架空）データであることを示す。true のレコードを実データとして扱わない */
  is_fictional?: boolean;
}

export interface CandidateRef {
  source_dataset: string;
  source_feature_id: string;
}

export interface Company {
  company_id: string;
  name: string;
  aliases: string[];
  official_website: string | null;
  display_color: DisplayColor | null;
  company_category: string[]; // "general_contractor" | "developer" | ...
  record_status: RecordStatus;
  created_at: ISODateTime;
  updated_at: ISODateTime;
  is_fictional?: boolean;
}

export interface Relationship {
  relationship_id: string;
  building_id: string;
  company_id: string;
  role: Role;
  /** role=other のときの役割名（根拠必須） */
  role_detail: string | null;
  relationship_scope: RelationshipScope;
  directness: Directness;
  /** 確認できた場合のみ。null = 不明。自動補完・合計100%調整は禁止 */
  stake_percentage: number | null;
  stake_subject: RelationshipScope | null;
  /** 主たる運営会社か（role=operator のときのみ意味を持つ） */
  primary_designation: PrimaryDesignation;
  /** 施工JV等の扱い（§2.7） */
  jv: { jv_name: string; member_role_note: string | null } | null;
  valid_from: ISODate | null;
  valid_to: ISODate | null;
  /** 対象時点（基準日） */
  as_of_date: ISODate | null;
  source_ids: string[];
  verification_status: VerificationStatus;
  /** 抽出方法。AI抽出は候補止まり（付録C.2-6） */
  extraction_method: "manual" | "ai_candidate" | "import";
  reviewed_by: string | null;
  reviewed_at: ISODateTime | null;
  notes: string | null;
  created_at: ISODateTime;
  updated_at: ISODateTime;
  is_fictional?: boolean;
}

export type SourceType =
  | "official_site"
  | "ir"
  | "press_release"
  | "securities_report"
  | "government"
  | "registry"
  | "news"
  | "other"
  | "fictional_demo";

export interface Evidence {
  source_id: string;
  source_title: string;
  publisher: string;
  source_url: string | null;
  source_type: SourceType;
  published_at: ISODate | null;
  accessed_at: ISODate; // 確認日
  license_or_terms_note: string | null;
  /** 必要最小限の要約。長文転載しない */
  supporting_excerpt_or_fact: string;
  /** 根拠箇所（ページ番号・見出し等） */
  locator: string | null;
  evidence_status: VerificationStatus;
  internal_review_note: string | null;
  is_fictional?: boolean;
}

export interface Facility {
  facility_id: string;
  name: string;
  address_or_area: string | null;
  notes: string | null;
  is_fictional?: boolean;
}

export interface BuildingImage {
  image_id: string;
  building_id: string;
  asset_url_or_storage_key: string;
  creator_or_source: string;
  license: string;
  credit_text: string;
  review_status: VerificationStatus;
}

/** 変更履歴（§7） */
export interface ChangeLogEntry {
  at: ISODateTime;
  actor: string;
  entity: "building" | "company" | "relationship" | "evidence" | "candidate";
  entity_id: string;
  action: "create" | "update" | "status_change" | "archive" | "ingest";
  summary: string;
}

/** 地図に描画する建物フィーチャのプロパティ（公開バンドル） */
export interface MapFeatureProps {
  fid: number; // feature-state 用の数値ID
  candidate_id: string; // "osm:way/123"
  building_id: string | null; // 確定建物レコードがあれば
  name: string | null;
  coverage_status: CoverageStatus;
  render_height: number; // 描画用（推定を含む。表示用の事実ではない）
  render_min_height: number;
  render_height_basis: "source_height" | "levels_estimate" | "default";
}

/** 公開データバンドル（publish.ts が生成し、フロントが読み込む） */
export interface PublicBundle {
  mode: "real" | "demo";
  generated_at: ISODateTime;
  buildings: Building[];
  companies: Company[];
  relationships: Relationship[];
  evidence: Evidence[];
  facilities: Facility[];
  images: BuildingImage[];
  /** 取込ソースの帰属表示・ライセンス */
  attributions: { source: string; text: string; license: string; url: string }[];
  stats: {
    candidate_count: number;
    published_building_count: number;
    published_relationship_count: number;
    withheld_relationship_count: number;
  };
}
