/**
 * デモモード用の【架空データ】を生成する。
 *
 * - 企業名・建物名・関係・出典はすべて架空。実在企業名・実在建物名は使わない。
 * - 見た目の再現のため、建物形状のみ OSM 建物候補（実在の形状）を借用する。
 *   形状を借用した建物には架空の名称を付け、元の OSM 名称はデモ表示に出さない。
 * - すべてのレコードに is_fictional: true を付け、実データモードの公開ゲートで必ず除外される。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BuildingCandidate } from "./lib/candidate";
import { polygonArea } from "./lib/candidate";
import type { Building, Company, Evidence, Relationship, Role, RelationshipScope, Facility } from "../src/domain/types";

const ROOT = join(import.meta.dirname, "..");
const NOW = "2026-11-04T00:00:00Z";
const ACCESSED = "2026-11-04";

const { candidates } = JSON.parse(readFileSync(join(ROOT, "data/ingest/osm/candidates.json"), "utf8")) as {
  candidates: BuildingCandidate[];
};

function company(id: string, name: string, color: string | null, cats: string[]): Company {
  return {
    company_id: id,
    name,
    aliases: [],
    official_website: null,
    display_color: color ? { value: color, kind: "app_assigned", source_id: null, note: "デモ用のアプリ内識別色（架空企業）" } : null,
    company_category: cats,
    record_status: "published",
    created_at: NOW,
    updated_at: NOW,
    is_fictional: true,
  };
}

// 赤（#e5243b）はフィルター状態色として予約しているため企業色に使わない
const companies: Company[] = [
  company("demo-c01", "デモ不動産ホールディングス（架空）", "#2f6fdf", ["developer", "operator"]),
  company("demo-c02", "デモ電鉄グループ（架空）", "#f08c00", ["developer", "operator"]),
  company("demo-c03", "デモ都市開発（架空）", "#1f9d55", ["developer", "operator"]),
  company("demo-c04", "デモ総合建設（架空）", "#7048e8", ["general_contractor"]),
  company("demo-c05", "デモ建設工業（架空）", "#0c8599", ["general_contractor"]),
  company("demo-c06", "デモプロパティサービス（架空）", null, ["property_manager"]),
  company("demo-c07", "デモアセットパートナーズ（架空）", null, ["investor"]),
  company("demo-c08", "デモ・リテール運営（架空）", "#d6336c", ["operator"]),
  company("demo-c09", "デモ工務店（架空）", "#5c940d", ["general_contractor"]),
];

type RelSpec = {
  c: string;
  role: Role;
  primary?: boolean;
  scope?: RelationshipScope;
  stake?: number;
  stakeSubject?: RelationshipScope;
  jv?: string;
  status?: Relationship["verification_status"];
  validTo?: string;
  validFrom?: string;
  directness?: Relationship["directness"];
  detail?: string;
};

type BSpec = { name: string; rels: RelSpec[]; review?: "completed" | "not_started" | "in_progress"; usage?: string; facility?: string };

const specs: BSpec[] = [
  { name: "デモタワーA", usage: "事務所・商業", facility: "demo-f01", rels: [
    { c: "demo-c01", role: "developer" }, { c: "demo-c01", role: "operator", primary: true },
    { c: "demo-c01", role: "owner", stake: 100, stakeSubject: "building" },
    { c: "demo-c04", role: "general_contractor", jv: "デモ総合・デモ建設工業JV（架空）" },
    { c: "demo-c05", role: "general_contractor", jv: "デモ総合・デモ建設工業JV（架空）" },
    { c: "demo-c06", role: "property_manager" } ] },
  { name: "デモタワーB", usage: "事務所", facility: "demo-f01", rels: [
    { c: "demo-c02", role: "developer" }, { c: "demo-c02", role: "operator", primary: true },
    { c: "demo-c07", role: "investor", scope: "spc", stake: 30, stakeSubject: "spc", directness: "indirect" },
    { c: "demo-c04", role: "general_contractor" } ] },
  { name: "デモスクエアC", usage: "商業", rels: [
    { c: "demo-c02", role: "operator" }, { c: "demo-c08", role: "operator" }, // 主たる運営会社を判定できない → 中立色
    { c: "demo-c03", role: "developer" }, { c: "demo-c05", role: "general_contractor" } ] },
  { name: "デモビルD", usage: "事務所", rels: [
    { c: "demo-c03", role: "developer" }, { c: "demo-c03", role: "operator", primary: true }, { c: "demo-c09", role: "general_contractor" } ] },
  { name: "デモビルE", usage: "商業", rels: [
    { c: "demo-c01", role: "operator", primary: true, validTo: "2021-03-31" }, // 過去の運営会社（期限切れ）
    { c: "demo-c08", role: "operator", primary: true, validFrom: "2021-04-01" },
    { c: "demo-c04", role: "general_contractor" } ] },
  { name: "デモレジデンスF", usage: "共同住宅", rels: [{ c: "demo-c03", role: "developer" }, { c: "demo-c05", role: "general_contractor" }] }, // 運営会社なし → 中立色
  { name: "デモビルG", usage: "事務所", review: "completed", rels: [] }, // 調査済み・公開情報で確認できず
  { name: "デモビルH", usage: "事務所", rels: [
    { c: "demo-c01", role: "operator", primary: true, status: "under_review" }, // 未レビュー → 公開されない
  ] },
  { name: "デモテラスI", usage: "商業・事務所", rels: [
    { c: "demo-c02", role: "developer" }, { c: "demo-c02", role: "owner", scope: "land" },
    { c: "demo-c08", role: "operator", primary: true }, { c: "demo-c09", role: "general_contractor" } ] },
  { name: "デモビルJ", usage: "ホテル", rels: [
    { c: "demo-c03", role: "operator", primary: true }, { c: "demo-c07", role: "investor", scope: "fund", stakeSubject: "fund" },
    { c: "demo-c04", role: "general_contractor" } ] },
  { name: "デモビルK", usage: "事務所", rels: [
    { c: "demo-c01", role: "owner" }, { c: "demo-c01", role: "operator", primary: true }, { c: "demo-c06", role: "property_manager" } ] },
  { name: "デモビルL", usage: "商業", rels: [
    { c: "demo-c08", role: "operator", primary: true }, { c: "demo-c05", role: "general_contractor" } ] },
  { name: "デモビルM", usage: "事務所", rels: [
    { c: "demo-c02", role: "operator", primary: true }, { c: "demo-c02", role: "other", detail: "デモ上の命名権スポンサー（架空）" } ] },
  { name: "デモビルN", usage: "事務所", rels: [
    { c: "demo-c03", role: "operator", primary: true }, { c: "demo-c09", role: "general_contractor" } ] },
  { name: "デモビルO", usage: "共同住宅", review: "in_progress", rels: [] },
  { name: "デモビルP", usage: "商業", rels: [
    { c: "demo-c01", role: "developer" }, { c: "demo-c01", role: "operator", primary: true }, { c: "demo-c04", role: "general_contractor" } ] },
  { name: "デモビルQ", usage: "事務所", rels: [
    { c: "demo-c02", role: "operator", primary: true }, { c: "demo-c05", role: "general_contractor" } ] },
  { name: "デモビルR", usage: "事務所", rels: [
    { c: "demo-c07", role: "investor", stake: 49, stakeSubject: "building" }, // 出資比率は記録された値のみ。残り51%を推測しない
    { c: "demo-c06", role: "property_manager" } ] },
  { name: "デモビルS", usage: "商業", rels: [
    { c: "demo-c08", role: "operator", primary: true }, { c: "demo-c03", role: "developer" } ] },
  { name: "デモビルT", usage: "事務所", rels: [
    { c: "demo-c03", role: "operator", primary: true }, { c: "demo-c04", role: "general_contractor" } ] },
];

// 形状借用：高さ情報のある大きめの建物を、エリア内で偏りが出ないよう選ぶ
const pool = candidates
  .filter((c) => c.height_m && c.height_m >= 30 && polygonArea(c.geometry) > 600)
  .sort((a, b) => (b.height_m ?? 0) - (a.height_m ?? 0));
const chosen: BuildingCandidate[] = [];
for (const c of pool) {
  if (chosen.length >= specs.length) break;
  const far = chosen.every((o) => Math.hypot((o.centroid[0] - c.centroid[0]) * 90, (o.centroid[1] - c.centroid[1]) * 111) > 0.09);
  if (far) chosen.push(c);
}
if (chosen.length < specs.length) throw new Error(`形状借用候補が不足: ${chosen.length}`);

const buildings: Building[] = [];
const relationships: Relationship[] = [];
const evidence: Evidence[] = [];
let rn = 0;
specs.forEach((s, i) => {
  const cand = chosen[i];
  const bid = `demo-b${String(i + 1).padStart(2, "0")}`;
  buildings.push({
    building_id: bid,
    name: `${s.name}（架空）`,
    aliases: [],
    address: `デモ区デモ町${i + 1}-${(i * 7) % 20 + 1}（架空住所）`,
    latitude: cand.centroid[1],
    longitude: cand.centroid[0],
    completion_year: null,
    completion_date: null,
    usage: s.usage ?? null,
    height_m: null, // 架空建物の高さを事実として表示しない（描画には形状元の値を使う）
    above_ground_floors: null,
    below_ground_floors: null,
    facility_id: s.facility ?? null,
    record_status: "published",
    candidate_refs: [{ source_dataset: "osm", source_feature_id: cand.source_feature_id }],
    identity_note: "デモ用：OSM建物形状を借用した架空建物",
    source_ids: [],
    relationship_review: {
      status: s.review ?? (s.rels.length ? "completed" : "not_started"),
      completed_at: s.review === "completed" || s.rels.length ? ACCESSED : null,
      note: s.review === "completed" && !s.rels.length ? "デモ：調査済みだが公開情報で関係企業を確認できなかった例" : null,
    },
    created_at: NOW,
    updated_at: NOW,
    is_fictional: true,
  });
  for (const r of s.rels) {
    rn++;
    const sid = `demo-src-${String(rn).padStart(3, "0")}`;
    evidence.push({
      source_id: sid,
      source_title: `デモ用架空資料 No.${rn}`,
      publisher: "（架空）",
      source_url: null,
      source_type: "fictional_demo",
      published_at: null,
      accessed_at: ACCESSED,
      license_or_terms_note: "架空データ",
      supporting_excerpt_or_fact: "画面確認用の架空データです。実在の資料・企業・建物とは関係ありません。",
      locator: null,
      evidence_status: "verified",
      internal_review_note: null,
      is_fictional: true,
    });
    const status = r.status ?? "verified";
    relationships.push({
      relationship_id: `demo-r${String(rn).padStart(3, "0")}`,
      building_id: bid,
      company_id: r.c,
      role: r.role,
      role_detail: r.detail ?? null,
      relationship_scope: r.scope ?? "building",
      directness: r.directness ?? "direct",
      stake_percentage: r.stake ?? null,
      stake_subject: r.stakeSubject ?? (r.stake !== undefined ? "building" : null),
      primary_designation: r.role === "operator" ? (r.primary ? "primary" : "undetermined") : "undetermined",
      jv: r.jv ? { jv_name: r.jv, member_role_note: null } : null,
      valid_from: r.validFrom ?? null,
      valid_to: r.validTo ?? null,
      as_of_date: ACCESSED,
      source_ids: [sid],
      verification_status: status,
      extraction_method: "manual",
      reviewed_by: status === "verified" ? "demo-reviewer" : null,
      reviewed_at: status === "verified" ? NOW : null,
      notes: null,
      created_at: NOW,
      updated_at: NOW,
      is_fictional: true,
    });
  }
});

const facilities: Facility[] = [
  { facility_id: "demo-f01", name: "デモ街区（架空）", address_or_area: "デモ区", notes: "複数棟をまとめる施設単位の例（架空）", is_fictional: true },
];

const out = join(ROOT, "data/demo");
mkdirSync(out, { recursive: true });
const w = (n: string, v: unknown) => writeFileSync(join(out, n), JSON.stringify(v, null, 2) + "\n");
w("buildings.json", buildings);
w("companies.json", companies);
w("relationships.json", relationships);
w("evidence.json", evidence);
w("facilities.json", facilities);
console.log(`demo: buildings=${buildings.length} companies=${companies.length} relationships=${relationships.length}`);
