import { FLOOR_HEIGHT_M } from "../domain/listHeight";
import { formatStake, isActive, primaryOperatorId } from "../domain/logic";
import { ROLE_LONG_LABELS, SCOPE_LABELS, type Building, type Company, type Evidence, type Relationship } from "../domain/types";

export const UNKNOWN = "公開情報では確認できず";

export function latestCheckedDate(rels: Relationship[], evidenceById: Map<string, Evidence>): string | null {
  let max: string | null = null;
  for (const r of rels)
    for (const s of r.source_ids) {
      const d = evidenceById.get(s)?.accessed_at;
      if (d && (!max || d > max)) max = d;
    }
  return max;
}

export function companyNames(rels: Relationship[], companyById: Map<string, Company>): string {
  return [...new Set(rels.map((r) => companyById.get(r.company_id)?.name ?? r.company_id))].join("、");
}

/** 運営会社の表示文言（主たる会社が判定できない場合は列挙し、その旨を明示） */
export function operatorSummary(rels: Relationship[], companyById: Map<string, Company>, today: string) {
  const ops = rels.filter((r) => r.role === "operator" && isActive(r, today));
  if (!ops.length) return null;
  const primary = primaryOperatorId(rels, today);
  if (primary) return { text: companyById.get(primary)?.name ?? primary, primary: true };
  return { text: `${companyNames(ops, companyById)}（主たる運営会社は未判定）`, primary: false };
}

export function relationshipStatusLabel(b: Building | undefined, relCount: number): { text: string; tone: "ok" | "muted" | "warn" } {
  if (!b) return { text: "企業関係未確認", tone: "warn" };
  if (relCount > 0) return { text: "企業関係 確認済み", tone: "ok" };
  if (b.relationship_review.status === "completed") return { text: "調査済み：公開情報では確認できず", tone: "muted" };
  if (b.relationship_review.status === "in_progress") return { text: "企業関係 調査中（未確認）", tone: "warn" };
  return { text: "企業関係未確認", tone: "warn" };
}

export function RelationshipMeta({ r, evidenceById }: { r: Relationship; evidenceById: Map<string, Evidence> }) {
  const stake = formatStake(r);
  const meta: string[] = [];
  if (r.relationship_scope !== "building") meta.push(`対象: ${SCOPE_LABELS[r.relationship_scope]}`);
  if (r.directness === "indirect") meta.push("間接");
  if (r.jv) meta.push(`JV: ${r.jv.jv_name}`);
  if (r.role === "other" && r.role_detail) meta.push(r.role_detail);
  if (stake) meta.push(`出資比率 ${stake}${r.stake_subject ? `（${SCOPE_LABELS[r.stake_subject]}に対して）` : ""}`);
  else if (r.role === "investor") meta.push(`出資比率: ${UNKNOWN}`);
  if (r.valid_from || r.valid_to) meta.push(`期間: ${r.valid_from ?? "不明"} 〜 ${r.valid_to ?? "現在"}`);
  if (r.as_of_date) meta.push(`対象時点: ${r.as_of_date}`);
  const srcs = r.source_ids.map((s) => evidenceById.get(s)).filter((e): e is Evidence => !!e);
  return (
    <div className="relmeta">
      {meta.length > 0 && <div className="relmeta__line">{meta.join(" ／ ")}</div>}
      <ul className="relmeta__sources">
        {srcs.map((e) => (
          <li key={e.source_id}>
            出典:{" "}
            {e.source_url ? (
              <a href={e.source_url} target="_blank" rel="noreferrer noopener">
                {e.source_title}
              </a>
            ) : (
              e.source_title
            )}
            （{e.publisher}、確認日 {e.accessed_at}
            {e.locator ? `、${e.locator}` : ""}）
          </li>
        ))}
      </ul>
    </div>
  );
}

export { ROLE_LONG_LABELS };

/** 地図で建物を描くときの仮の高さ（高さ・階数のタグがない建物） */
export const DEFAULT_RENDER_HEIGHT_M = 9;

/** 「28」「28階」「２８階」などから階数の数（なければ null） */
export function floorNumber(s: string | number | null | undefined): number | null {
  const n = Number(String(s ?? "").normalize("NFKC").replace(/階$/, "").trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * 階数の表示（地上・地下）。例：「28階・地下2階」「地下2階」。どちらもなければ null
 * （2026-12-06 ユーザー指示「地下何階まであるかも階数のところに出す」）
 */
export function floorsText(above: number | null, below: number | null): string | null {
  if (above && below) return `${above}階・地下${below}階`;
  if (above) return `${above}階`;
  if (below) return `地下${below}階`;
  return null;
}

/** 高さの表示文言。実測（PLATEAU）> 高さタグ > 階数からの目安 > 不明（地図では仮の高さで描画）の順 */
export function heightText(height: number | null, levels: number | null, measured: number | null = null, text: { height: number | null; levels: number | null; guess?: number | null } | null = null, survey: string | null = null): string {
  // 県の航空測量（建物込みの高さ−地面の高さ）から計算したもの（2026-12-30）
  if (measured !== null && measured > 0 && survey) return `約${Math.round(measured)} m（${survey}から計算）`;
  if (measured !== null && measured > 0) return `${Math.round(measured * 10) / 10} m（実測・PLATEAU）`;
  if (height !== null && height > 0) return `${Math.round(height * 10) / 10} m`;
  // 調査データの文章の「高さ◯m」「地上◯階」（2026-12-03。未確認）
  if (text?.height) return `${text.height} m（資料から・未確認）`;
  if (levels !== null && levels > 0) return `約${Math.round(levels * FLOOR_HEIGHT_M)} m（${levels}階からの目安）`;
  if (text?.levels) return `約${Math.round(text.levels * FLOOR_HEIGHT_M)} m（資料の地上${text.levels}階からの目安・未確認）`;
  // 似た建物（同じ種類・広さ・まわりの様子）の実測の真ん中の値（2026-12-30）
  if (text?.guess) return `約${Math.round(text.guess)} m（似た建物からの目安）`;
  return `不明（地図では仮に${DEFAULT_RENDER_HEIGHT_M} mで表示）`;
}
