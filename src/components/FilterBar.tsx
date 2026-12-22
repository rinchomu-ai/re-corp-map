import { memo, useMemo, useState } from "react";
import { isReitName, type MapMode } from "../domain/logic";
import { type Company } from "../domain/types";
import { useCompanyLabel, useCompanyNoteIndex } from "./CompanyNotes";
import { companyMajorColor } from "../domain/companyColors";
import { normalizeCompany } from "../domain/companyNotes";
import { availableGroups, isGroupOn, toggleGroup } from "../domain/roleGroups";
import { href } from "../router";
import { TENURE_KINDS } from "../domain/tenure";
import { ESTATE_MIN_BUILDINGS_UNVERIFIED, isEstateCompany } from "../domain/estateCompany";

type ChipCompany = Company & { is_unverified?: boolean; revenue?: number | null; is_real_estate?: boolean };
/** all = すべての会社（不動産会社でない鉄道・商社・学校なども。2026-12-02 追加） */
export type FilterTab = "all" | "estate" | "reit" | "gc";
type Tab = FilterTab;
const MAX_CHIPS = 40;
/** 未検証の会社は、関係建物がこの数以上のときだけボタンに出す（それ以外は検索から選べる） */
const MIN_BUILDINGS_UNVERIFIED = 3;
/** 不動産会社の列に出す役割（開発・所有・管理） */
const ESTATE_ROLES = ["developer", "owner", "property_manager"];
/** 自治体・国の機関（「〇〇市」「〇〇県」「〇〇省」「〇〇地方整備局」など） */
const PUBLIC_BODY = /^(.{2,4}[都道府県])?.{1,8}[市区町村]$|^(東京都|北海道|京都府|大阪府|.{2,3}県)$|^(国|日本国)$|省|庁|地方整備局|地方航空局|財務局|運輸局/;

interface Props {
  companies: ChipCompany[];
  /** 会社ごとの関係建物数（全役割） */
  companyCounts: Map<string, number>;
  gcCompanies: ChipCompany[];
  /** 施工会社としての建物数 */
  gcCounts: Map<string, number>;
  /** ゼネコンとして扱う会社（施工の件数が他の役割以上）。不動産会社の列から除く */
  gcCompanyIds?: Set<string>;
  mode: MapMode;
  matchedCount: number | null;
  /** うち未検証の参考情報による該当数 */
  matchedUnverified?: number;
  /** 会社ごとにデータがある役割（ボタンを必要な分だけ出すため） */
  companyRoles?: Map<string, Set<string>>;
  /** 会社ごと・役割ごとの建物（役割ボタンに件数を出す） */
  companyRoleBuildings?: Map<string, Map<string, Set<string>>>;
  onChange: (m: MapMode) => void;
  /** タブを切り替えたとき（ゼネコンタブでは建物をゼネコンの色で塗るため） */
  onTabChange?: (t: FilterTab) => void;
}

/**
 * 企業フィルター。不動産会社（開発・所有・運営・投資）とゼネコン（施工）を別の列に分ける。
 *  - 不動産会社を選ぶ → 企業別フィルター（関係する建物）
 *  - ゼネコンを選ぶ   → ゼネコン絞り込み（施工した建物だけ）
 *  - REIT のタブ     → REIT（投資法人）が所有する建物だけを強調。REIT 名を選ぶとその REIT の建物だけ
 */
export const FilterBar = memo(function FilterBar({
  companies,
  companyCounts,
  gcCompanies,
  gcCounts,
  gcCompanyIds,
  mode,
  matchedCount,
  companyRoles,
  companyRoleBuildings,
  onChange,
  onTabChange,
}: Props) {
  const [tabState, setTab] = useState<Tab>("estate");
  const label = useCompanyLabel();
  // 丸印の色：地図と同じ会社の色（REIT はスポンサーの色。2026-12-03）
  const noteIdx = useCompanyNoteIndex();
  const reitGroup = (name: string) => noteIdx?.get(normalizeCompany(name))?.group;
  const reitIds = useMemo(() => new Set(companies.filter((c) => isReitName(c.name)).map((c) => c.company_id)), [companies]);
  const tab: Tab =
    mode.kind === "gc"
      ? "gc"
      : mode.kind === "reit"
        ? "reit"
        : mode.kind === "company"
          ? reitIds.has(mode.companyId)
            ? "reit"
            : tabState === "all"
              ? "all"
              : "estate"
          : tabState;

  // 会社は全国で約7万社。画面が変わるたび（建物を押す・地図を動かす）に数え直すと止まるので、会社のデータが変わったときだけ計算する（2026-12-22）
  const { estate, allCompanies, reits, gcs } = useMemo(() => {
  const companyIds = new Set(companies.map((c) => c.company_id));
  const isGc = (c: ChipCompany) => gcCompanyIds?.has(c.company_id) ?? false;
  // 大きい会社（売上高の大きい順）から左に。売上高が不明な会社は後ろに回し、その中では建物数順
  // 不動産会社タブでは、不動産業の会社を先に並べる（確認済みの企業は常に先頭）
  const sortBy = (counts: Map<string, number>, realEstateFirst = false) => (a: ChipCompany, b: ChipCompany) =>
    Number(!!a.is_unverified) - Number(!!b.is_unverified) ||
    (realEstateFirst ? Number(!!b.is_real_estate) - Number(!!a.is_real_estate) : 0) ||
    (b.revenue ?? -1) - (a.revenue ?? -1) ||
    (counts.get(b.company_id) ?? 0) - (counts.get(a.company_id) ?? 0);

  const enough = (c: ChipCompany, counts: Map<string, number>) => (counts.get(c.company_id) ?? 0) >= (c.is_unverified ? MIN_BUILDINGS_UNVERIFIED : 1);
  // 不動産会社の列は、開発・所有・管理で出てくる会社だけ（2026-11-29 ユーザー指定）。店・鉄道・ホテルの運営会社や、
  // 自治体・国の機関（公共施設の設置者・所有者）は列に出さない（建物のカードと検索には出る）。UR・住宅供給公社などは残す
  const estateCounts = new Map<string, number>();
  const allRoleCounts = new Map<string, number>();
  for (const [id, byRole] of companyRoleBuildings ?? []) {
    const s = new Set<string>();
    for (const r of ESTATE_ROLES) byRole.get(r)?.forEach((b) => s.add(b));
    estateCounts.set(id, s.size);
    const all = new Set<string>();
    for (const set of byRole.values()) set.forEach((b) => all.add(b));
    allRoleCounts.set(id, all.size);
  }
  // 2026-12-02：不動産会社の列は本来の不動産会社だけ（鉄道・商社・学校などは「すべて」タブへ）。
  // 参考情報だけの会社は、分譲・所有・管理の建物が10棟以上のものだけボタンに出す（検索からは全部選べる）
  const estateOk = (c: ChipCompany) => {
    if (!companyRoleBuildings) return enough(c, companyCounts);
    const n = estateCounts.get(c.company_id) ?? 0;
    if (!isEstateCompany(c.name, { isRealEstate: c.is_real_estate, estateBuildings: n, allBuildings: allRoleCounts.get(c.company_id) ?? 0 })) return false;
    return n >= (c.is_unverified ? ESTATE_MIN_BUILDINGS_UNVERIFIED : 1);
  };
  const estate = companies
    .filter((c) => !isGc(c) && !reitIds.has(c.company_id) && !PUBLIC_BODY.test(c.name) && estateOk(c))
    .sort(sortBy(companyCounts, true));
  // すべて：不動産会社・REIT・ゼネコンに分けず、関係建物のある会社を全部（自治体などの公共の機関も含む）
  const allCompanies = [...companies, ...gcCompanies.filter((g) => !companyIds.has(g.company_id))]
    .filter((c) => enough(c, companyCounts))
    .sort(sortBy(companyCounts));
  // REIT は所有している棟数の多い順
  const reits = companies
    .filter((c) => reitIds.has(c.company_id) && (companyCounts.get(c.company_id) ?? 0) >= 1)
    .sort((a, b) => (companyCounts.get(b.company_id) ?? 0) - (companyCounts.get(a.company_id) ?? 0));
  const gcs = gcCompanies.filter((c) => enough(c, gcCounts)).sort(sortBy(gcCounts));
  return { estate, allCompanies, reits, gcs };
  }, [companies, companyCounts, gcCompanies, gcCounts, gcCompanyIds, companyRoleBuildings, reitIds]);
  const list = (tab === "all" ? allCompanies : tab === "estate" ? estate : tab === "reit" ? reits : gcs).slice(0, tab === "reit" ? 80 : MAX_CHIPS);
  const counts = tab === "gc" ? gcCounts : companyCounts;

  const selectedId = mode.kind === "company" || mode.kind === "gc" ? mode.companyId : null;
  // 「すべて」：REIT タブでは REIT の建物全部を強調、ほかのタブでは絞り込みなし
  const allMode: MapMode = tab === "reit" ? { kind: "reit" } : { kind: "normal" };
  const allOn = mode.kind === allMode.kind;
  if (selectedId && !list.some((c) => c.company_id === selectedId)) {
    const extra = (tab === "gc" ? gcCompanies : companies).find((c) => c.company_id === selectedId);
    if (extra) list.unshift(extra);
  }
  const roles = mode.kind === "company" ? mode.roles : null;
  const nameOf = (id: string) => companies.find((c) => c.company_id === id)?.name ?? id;
  // 選択中の会社にデータがある役割だけボタンを出す（1種類しかなければ出さない）。施工はゼネコンの列で扱う
  const groups = mode.kind === "company" ? availableGroups(companyRoles?.get(mode.companyId)).filter((g) => g.id !== "build") : [];

  function pick(c: ChipCompany) {
    if (selectedId === c.company_id) return onChange(allMode);
    onChange(tab === "gc" ? { kind: "gc", companyId: c.company_id } : { kind: "company", companyId: c.company_id, roles: null });
  }

  return (
    <div className="filters">
      <div className="tabs" role="tablist" aria-label="会社の種類">
        {(
          [
            ["all", "すべて", allCompanies.length],
            ["estate", "不動産会社", estate.length],
            ["reit", "REIT", reits.length],
            ["gc", "ゼネコン", gcs.length],
          ] as const
        ).map(([id, label, n]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={`tab ${tab === id ? "tab--on" : ""}`}
            onClick={() => {
              setTab(id);
              onTabChange?.(id);
              // REIT タブを開いたら、すぐに REIT の建物だけを強調する
              if (id === "reit") onChange({ kind: "reit" });
              else if (mode.kind !== "normal") onChange({ kind: "normal" });
            }}
          >
            {label}
            <span className="chip__count">{n}</span>
          </button>
        ))}
        {/* REITの一覧（名前と何系か）。タブの並びの右端にいつも出す（2026-12-02 ユーザー指示「場所が分かりにくい」） */}
        <a className="tab tab--link" href={href.reits()}>
          REIT一覧
        </a>
        {/* マンション・オフィスビルのブランドの一覧（2026-12-03 ユーザー指示） */}
        <a className="tab tab--link" href={href.brands("mansion")}>
          マンションブランド
        </a>
        <a className="tab tab--link" href={href.brands("office")}>
          オフィスビルブランド
        </a>
        {/* 計画中・工事中の建物の一覧（予定表示） */}
        <a className="tab tab--link" href={href.planned()}>
          計画中の建物
        </a>
      </div>

      <div className="chips" role="toolbar" aria-label="区分で絞り込む">
        <span className="chip__count">区分</span>
        {TENURE_KINDS.map((k) => {
          const cur = mode.kind === "tenure" ? mode.kinds : [];
          const on = cur.includes(k.code);
          return (
            <button
              key={k.code}
              className={`chip ${on ? "chip--on" : ""}`}
              aria-pressed={on}
              onClick={() => {
                const next = on ? cur.filter((c) => c !== k.code) : [...cur, k.code];
                onChange(next.length ? { kind: "tenure", kinds: next } : { kind: "normal" });
              }}
            >
              {k.label}
            </button>
          );
        })}
      </div>

      <div className="chips" role="toolbar" aria-label={tab === "all" ? "会社で絞り込む" : tab === "estate" ? "不動産会社で絞り込む" : tab === "reit" ? "REITで絞り込む" : "ゼネコンで絞り込む"}>
        <button className={`chip chip--all ${allOn ? "chip--on" : ""}`} aria-pressed={allOn} onClick={() => onChange(allMode)}>
          {tab === "reit" ? "REITすべて" : "絞り込みなし"}
        </button>
        {list.map((c) => (
          <button
            key={c.company_id}
            className={`chip ${selectedId === c.company_id ? "chip--on" : ""} ${c.is_unverified ? "chip--unverified" : ""}`}
            
            aria-pressed={selectedId === c.company_id}
            onClick={() => pick(c)}
          >
            <span className="chip__dot" style={{ background: companyMajorColor(c.name, reitGroup, tab === "gc") ?? c.display_color?.value ?? (c.is_unverified ? "#ff8a00" : "#9aa3ae") }} aria-hidden="true" />
            {c.name}
            {label(c.name) !== c.name && <span className="chip__note">{label(c.name).slice(c.name.length)}</span>}
            <span className="chip__count">{counts.get(c.company_id)}</span>
          </button>
        ))}
        {list.length === 0 && <span className="chips__empty">この種類の企業データはまだありません</span>}
      </div>

      {mode.kind === "company" && (
        <div className="filterbar" aria-live="polite">
          <div className="filterbar__head">
            <strong>{label(nameOf(mode.companyId))}</strong> が関係する建物
            <span className="filterbar__count">
              該当 {matchedCount ?? 0}棟
            </span>
            <button className="btn btn--small" onClick={() => onChange({ kind: "normal" })}>
              解除
            </button>
          </div>
          {groups.length >= 2 && (
            <div className="roles" role="group" aria-label="対象とする役割">
              {groups.map((g) => {
                const on = isGroupOn(g, roles);
                // そのまとまりの役割のどれかで関わっている建物の数（重ねて数えない）
                const byRole = companyRoleBuildings?.get(mode.companyId);
                const n = byRole ? new Set(g.roles.flatMap((r) => [...(byRole.get(r) ?? [])])).size : null;
                return (
                  <button
                    key={g.id}
                    className={`role ${on ? "role--on" : ""}`}
                    aria-pressed={on}
                    aria-label={g.label}
                    title={n != null ? `${g.label}：${n.toLocaleString()}棟` : g.label}
                    onClick={() => mode.kind === "company" && onChange({ ...mode, roles: toggleGroup(g, roles, groups) })}
                  >
                    {g.label}
                    {n != null && <span className="role__count">{n.toLocaleString()}</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
      {mode.kind === "tenure" && (
        <div className="filterbar" aria-live="polite">
          <div className="filterbar__head">
            <strong>区分</strong>：{mode.kinds.map((c) => TENURE_KINDS.find((k) => k.code === c)?.label).join("・")}（推定を含む）
            <span className="filterbar__count">該当 {matchedCount ?? 0}棟</span>
            <button className="btn btn--small" onClick={() => onChange({ kind: "normal" })}>
              解除
            </button>
          </div>
        </div>
      )}
      {mode.kind === "reit" && (
        <div className="filterbar" aria-live="polite">
          <div className="filterbar__head">
            <strong>REIT（投資法人）</strong> が所有する建物
            <span className="filterbar__count">
              該当 {matchedCount ?? 0}棟
            </span>
            <button className="btn btn--small" onClick={() => onChange({ kind: "normal" })}>
              解除
            </button>
          </div>
        </div>
      )}
      {mode.kind === "gc" && (
        <div className="filterbar" aria-live="polite">
          <div className="filterbar__head">
            <strong>{label(nameOf(mode.companyId))}</strong> が建てた建物
            <span className="filterbar__count">
              {matchedCount ?? 0}棟
            </span>
            <button className="btn btn--small" onClick={() => onChange({ kind: "normal" })}>
              解除
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
