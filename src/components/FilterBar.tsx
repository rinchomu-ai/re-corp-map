import { useState } from "react";
import { type MapMode } from "../domain/logic";
import { type Company } from "../domain/types";
import { availableGroups, isGroupOn, toggleGroup } from "../domain/roleGroups";

type ChipCompany = Company & { is_unverified?: boolean };
const MAX_CHIPS = 30;
const MAX_GC = 60;

interface Props {
  companies: ChipCompany[];
  companyCounts: Map<string, number>;
  gcCompanies: ChipCompany[];
  /** 施工会社としての建物数 */
  gcCounts: Map<string, number>;
  mode: MapMode;
  matchedCount: number | null;
  /** うち未検証の参考情報による該当数 */
  matchedUnverified?: number;
  /** 会社ごとにデータがある役割（ボタンを必要な分だけ出すため） */
  companyRoles?: Map<string, Set<string>>;
  onChange: (m: MapMode) => void;
}

export function FilterBar({ companies, companyCounts, gcCompanies, gcCounts, mode, matchedCount, matchedUnverified = 0, companyRoles, onChange }: Props) {
  const [gcOpen, setGcOpen] = useState(false);
  // 関係が確認された建物の多い順（未決事項#5の暫定ルール）
  // 確認済みの企業を先に、未検証の参考情報の企業は建物数の多い順に上位のみ（他は検索から選べる）
  const byCount = (a: ChipCompany, b: ChipCompany) => (companyCounts.get(b.company_id) ?? 0) - (companyCounts.get(a.company_id) ?? 0);
  const withCount = companies.filter((c) => (companyCounts.get(c.company_id) ?? 0) > 0);
  const chips = [
    ...withCount.filter((c) => !c.is_unverified).sort(byCount),
    ...withCount.filter((c) => c.is_unverified).sort(byCount).slice(0, MAX_CHIPS),
  ];
  if (selected(mode) && !chips.some((c) => c.company_id === selected(mode))) {
    const extra = companies.find((c) => c.company_id === selected(mode));
    if (extra && mode.kind === "company") chips.unshift(extra);
  }
  const gcList = [...gcCompanies]
    .sort((a, b) => Number(!!a.is_unverified) - Number(!!b.is_unverified) || (gcCounts.get(b.company_id) ?? 0) - (gcCounts.get(a.company_id) ?? 0))
    .slice(0, MAX_GC);

  const selectedCompany = mode.kind === "company" ? mode.companyId : null;
  const selectedGc = mode.kind === "gc" ? mode.companyId : null;
  const roles = mode.kind === "company" ? mode.roles : null;
  const nameOf = (id: string) => companies.find((c) => c.company_id === id)?.name ?? id;

  // 選択中の会社にデータがある役割だけボタンを出す（1種類しかなければ出さない）
  const groups = mode.kind === "company" ? availableGroups(companyRoles?.get(mode.companyId)) : [];

  return (
    <div className="filters">
      <div className="chipsrow">
      <div className="chips" role="toolbar" aria-label="企業別フィルター">
        <button
          className={`chip chip--all ${mode.kind === "normal" ? "chip--on" : ""}`}
          aria-pressed={mode.kind === "normal"}
          onClick={() => onChange({ kind: "normal" })}
        >
          すべて
        </button>
        {chips.map((c) => (
          <button
            key={c.company_id}
            className={`chip ${selectedCompany === c.company_id ? "chip--on" : ""} ${c.is_unverified ? "chip--unverified" : ""}`}
            title={c.is_unverified ? "未検証の参考情報（Wikidata）による企業" : undefined}
            aria-pressed={selectedCompany === c.company_id}
            onClick={() =>
              onChange(selectedCompany === c.company_id ? { kind: "normal" } : { kind: "company", companyId: c.company_id, roles: null })
            }
          >
            <span className="chip__dot" style={{ background: c.display_color?.value ?? "#9aa3ae" }} aria-hidden="true" />
            {c.name}
            <span className="chip__count">{companyCounts.get(c.company_id)}</span>
          </button>
        ))}
        {gcCompanies.length > 0 && (
          <button
            className={`chip chip--gc ${mode.kind === "gc" ? "chip--on" : ""}`}
            aria-expanded={gcOpen}
            aria-haspopup="listbox"
            onClick={() => setGcOpen((v) => !v)}
          >
            ゼネコン{selectedGc ? `：${nameOf(selectedGc)}` : ""} ▾
          </button>
        )}
        {chips.length === 0 && <span className="chips__empty">企業関係の公開データはまだありません</span>}
      </div>

      {gcOpen && (
        <div className="popover" role="listbox" aria-label="施工会社（ゼネコン）で絞り込む">
          <div className="popover__title">施工会社として確認された建物だけを表示</div>
          {gcList.map((c) => {
            const n = gcCounts.get(c.company_id) ?? 0;
            return (
              <button
                key={c.company_id}
                role="option"
                aria-selected={selectedGc === c.company_id}
                className={`popover__item ${selectedGc === c.company_id ? "popover__item--on" : ""}`}
                onClick={() => {
                  onChange({ kind: "gc", companyId: c.company_id });
                  setGcOpen(false);
                }}
              >
                <span>
                  {c.name}
                  {c.is_unverified && <span className="tag-unverified">未検証</span>}
                </span>
                <span className="chip__count">{n}棟</span>
              </button>
            );
          })}
        </div>
      )}
      </div>

      {mode.kind === "company" && (
        <div className="filterbar" aria-live="polite">
          <div className="filterbar__head">
            <strong>{nameOf(mode.companyId)}</strong> が関係する建物
            <span className="filterbar__count">
              該当 {matchedCount ?? 0}棟{matchedUnverified > 0 && <small>（うち未検証 {matchedUnverified}）</small>}
            </span>
            <button className="btn btn--small" onClick={() => onChange({ kind: "normal" })}>
              解除
            </button>
          </div>
          {groups.length >= 2 && (
            <div className="roles" role="group" aria-label="対象とする役割">
              {groups.map((g) => {
                const on = isGroupOn(g, roles);
                return (
                  <button
                    key={g.id}
                    className={`role ${on ? "role--on" : ""}`}
                    aria-pressed={on}
                    onClick={() => mode.kind === "company" && onChange({ ...mode, roles: toggleGroup(g, roles, groups) })}
                  >
                    {g.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
      {mode.kind === "gc" && (
        <div className="filterbar" aria-live="polite">
          <div className="filterbar__head">
            施工会社 <strong>{nameOf(mode.companyId)}</strong>
            <span className="filterbar__count">
              施工 {matchedCount ?? 0}棟{matchedUnverified > 0 && <small>（うち未検証 {matchedUnverified}）</small>}
            </span>
            <button className="btn btn--small" onClick={() => onChange({ kind: "normal" })}>
              解除
            </button>
          </div>
          <div className="filterbar__note">開発・所有・運営など施工以外の関係は含みません</div>
        </div>
      )}
    </div>
  );
}

function selected(m: MapMode): string | null {
  return m.kind === "normal" ? null : m.companyId;
}
