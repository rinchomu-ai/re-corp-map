import { useState } from "react";
import { generalContractorBuildings, type MapMode } from "../domain/logic";
import { ROLES, ROLE_LABELS, type Company, type Relationship, type Role } from "../domain/types";

interface Props {
  companies: Company[];
  companyCounts: Map<string, number>;
  gcCompanies: Company[];
  relationships: Relationship[];
  mode: MapMode;
  matchedCount: number | null;
  onChange: (m: MapMode) => void;
}

export function FilterBar({ companies, companyCounts, gcCompanies, relationships, mode, matchedCount, onChange }: Props) {
  const [gcOpen, setGcOpen] = useState(false);
  // 関係が確認された建物の多い順（未決事項#5の暫定ルール）
  const chips = companies
    .filter((c) => (companyCounts.get(c.company_id) ?? 0) > 0)
    .sort((a, b) => (companyCounts.get(b.company_id) ?? 0) - (companyCounts.get(a.company_id) ?? 0));

  const selectedCompany = mode.kind === "company" ? mode.companyId : null;
  const selectedGc = mode.kind === "gc" ? mode.companyId : null;
  const roles = mode.kind === "company" ? mode.roles : null;
  const nameOf = (id: string) => companies.find((c) => c.company_id === id)?.name ?? id;

  function toggleRole(r: Role) {
    if (mode.kind !== "company") return;
    const cur = mode.roles ?? [...ROLES];
    const next = cur.includes(r) ? cur.filter((x) => x !== r) : [...cur, r];
    onChange({ ...mode, roles: next.length === ROLES.length ? null : next });
  }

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
            className={`chip ${selectedCompany === c.company_id ? "chip--on" : ""}`}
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
          {gcCompanies.map((c) => {
            const n = generalContractorBuildings(c.company_id, relationships).size;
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
                {c.name}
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
            <span className="filterbar__count">該当 {matchedCount ?? 0}棟</span>
            <button className="btn btn--small" onClick={() => onChange({ kind: "normal" })}>
              解除
            </button>
          </div>
          <div className="roles" role="group" aria-label="対象とする役割">
            {ROLES.map((r) => {
              const on = !roles || roles.includes(r);
              return (
                <button key={r} className={`role ${on ? "role--on" : ""}`} aria-pressed={on} onClick={() => toggleRole(r)}>
                  {ROLE_LABELS[r]}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {mode.kind === "gc" && (
        <div className="filterbar" aria-live="polite">
          <div className="filterbar__head">
            施工会社 <strong>{nameOf(mode.companyId)}</strong>
            <span className="filterbar__count">施工として確認 {matchedCount ?? 0}棟</span>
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
