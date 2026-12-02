/**
 * REIT（投資法人）の一覧：名前と「何系か」（スポンサー）を並べ、押すと詳細（資産運用会社・スポンサー・経緯）を開く
 * （2026-12-02 ユーザー指示「REITの情報を名前と何系なのかを書くような一覧ページ」）
 *
 * - 何系か：data/curated/reit-profiles.json（利用者が調べた内容）> 会社名の補足（company-notes）> 資産運用会社の最大株主（reit-sponsors）
 * - 並べる REIT：詳細のある REIT ＋ 株主の表がある REIT ＋ 地図に物件がある REIT（物件の多い順）
 */
import { Fragment, useEffect, useMemo, useState } from "react";
import { href } from "../router";
import { useHintIndex } from "../components/Hints";
import { useCompanyNoteIndex } from "../components/CompanyNotes";
import { PortfolioLine } from "../components/ReitProfile";
import { formatNote, normalizeCompany } from "../domain/companyNotes";
import { isReitName } from "../domain/logic";
import type { ReitSponsorsFile } from "../domain/reitSponsors";

export interface ReitProfile {
  code?: string;
  group?: string;
  country?: string;
  status?: "listed" | "private" | "merged" | "delisted";
  aliases?: string[];
  asset_manager?: string;
  sponsors?: string[];
  facts?: string[];
  sources?: string[];
}
export interface ReitProfilesFile {
  note?: string;
  reits: Record<string, ReitProfile>;
}

const STATUS_LABEL: Record<NonNullable<ReitProfile["status"]>, string> = { listed: "上場", private: "私募", merged: "合併で消滅", delisted: "上場廃止" };

export interface ReitRow {
  name: string;
  group: string;
  status: string;
  buildings: number;
  profile: ReitProfile | null;
  shareholders: { name: string; pct: number | null }[];
  asset_manager: string | null;
}

/** 一覧の行を作る（テストしやすいよう画面から切り離す） */
export function reitRows(
  profiles: ReitProfilesFile | null,
  sponsors: ReitSponsorsFile | null,
  noteGroup: (name: string) => string,
  mapCounts: Map<string, number>,
): ReitRow[] {
  const byKey = new Map<string, ReitRow>();
  const aliasOf = new Map<string, string>();
  for (const [name, p] of Object.entries(profiles?.reits ?? {})) for (const a of p.aliases ?? []) aliasOf.set(normalizeCompany(a), name);
  const keyOf = (name: string) => aliasOf.get(normalizeCompany(name)) ?? name;
  const row = (name: string) => {
    const k = normalizeCompany(keyOf(name));
    let r = byKey.get(k);
    if (!r) byKey.set(k, (r = { name: keyOf(name), group: "", status: "", buildings: 0, profile: null, shareholders: [], asset_manager: null }));
    return r;
  };
  for (const [name, p] of Object.entries(profiles?.reits ?? {})) {
    const r = row(name);
    r.profile = p;
    r.group = [p.country, p.group].filter(Boolean).join("・");
    r.status = p.status ? STATUS_LABEL[p.status] : "";
    r.asset_manager = p.asset_manager ?? null;
  }
  for (const [name, s] of Object.entries(sponsors?.reits ?? {})) {
    const r = row(name);
    if (!r.shareholders.length) r.shareholders = s.shareholders;
    r.asset_manager ??= s.asset_manager;
  }
  for (const [name, n] of mapCounts) if (isReitName(name)) row(name).buildings += n;
  for (const r of byKey.values()) if (!r.group) r.group = noteGroup(r.name);
  return [...byKey.values()].sort((a, b) => b.buildings - a.buildings || a.name.localeCompare(b.name, "ja"));
}

export function ReitListPage() {
  const hints = useHintIndex();
  const notes = useCompanyNoteIndex();
  const [profiles, setProfiles] = useState<ReitProfilesFile | null>(null);
  const [sponsors, setSponsors] = useState<ReitSponsorsFile | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const base = import.meta.env.BASE_URL;
    const get = <T,>(p: string) =>
      fetch(`${base}${p}`)
        .then((r) => (r.ok ? (r.json() as Promise<T>) : null))
        .catch(() => null);
    void get<ReitProfilesFile>("data/reit-profiles.json").then(setProfiles);
    void get<ReitSponsorsFile>("data/reit-sponsors.json").then(setSponsors);
  }, []);
  const rows = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of hints.companies.values()) if (isReitName(c.name)) counts.set(c.name, (counts.get(c.name) ?? 0) + (c.byRole.get("owner")?.size ?? c.cids.size));
    const noteGroup = (name: string) => formatNote(notes?.get(normalizeCompany(name))).replace(/^（|）$/g, "");
    return reitRows(profiles, sponsors, noteGroup, counts);
  }, [hints, notes, profiles, sponsors]);
  const s = q.trim();
  const shown = s ? rows.filter((r) => r.name.includes(s) || r.group.includes(s) || (r.profile?.aliases ?? []).some((a) => a.includes(s))) : rows;
  const withGroup = rows.filter((r) => r.group).length;

  return (
    <div className="page" role="dialog" aria-modal="true" aria-label="REITの一覧">
      <header className="page__head">
        <a className="page__back" href={href.map()} aria-label="地図に戻る">
          ← 地図
        </a>
        <h1 className="page__title">REITの一覧</h1>
      </header>
      <div className="page__body">
        <p className="trivia__lead">
          REIT（投資法人）{rows.length}件のうち、{withGroup}件はスポンサー（何系か）が分かっています。名前を押すと、資産運用会社・スポンサー・経緯を開きます。「地図の物件」は地図で所有者として出ている建物の数です。
        </p>
        <input className="trivia__search" type="search" placeholder="REIT名・スポンサーで絞り込み" value={q} onChange={(e) => setQ(e.target.value)} aria-label="REITを絞り込む" />
        {!profiles && !sponsors && <p>読み込み中…</p>}
        <div className="admin__scroll">
          <table className="admin-table admin-table--left reit-list">
            <thead>
              <tr>
                <th>REIT</th>
                <th>何系か（スポンサー）</th>
                <th>状態</th>
                <th>地図の物件</th>
              </tr>
            </thead>
            <tbody>
              {/* 列は狭く、長い名前はマスの中で左右に動かして読む。詳細は下の行に表の全幅で開く（2026-12-02 ユーザー指示） */}
              {shown.map((r) => (
                <Fragment key={r.name}>
                  <tr>
                    <td>
                      <button type="button" className="reit-list__name" aria-expanded={open === r.name} onClick={() => setOpen(open === r.name ? null : r.name)}>
                        <span className="reit-list__scroll">
                          {open === r.name ? "▾ " : "▸ "}
                          {r.name}
                          {r.profile?.code && <span className="muted small">（{r.profile.code}）</span>}
                        </span>
                      </button>
                    </td>
                    <td>
                      <span className="reit-list__scroll">{r.group || <span className="muted">不明</span>}</span>
                    </td>
                    <td className="reit-list__nowrap">{r.status || (r.buildings || r.shareholders.length ? "上場・私募" : "")}</td>
                    <td className="reit-list__nowrap">{r.buildings ? `${r.buildings.toLocaleString()}棟` : "—"}</td>
                  </tr>
                  {open === r.name && (
                    <tr>
                      <td colSpan={4}>
                        <ReitDetail r={r} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function ReitDetail({ r }: { r: ReitRow }) {
  const p = r.profile;
  return (
    <div className="reit-list__detail small">
      {p?.aliases?.length ? <p>旧名など：{p.aliases.join("・")}</p> : null}
      {r.asset_manager && <p>資産運用会社：{r.asset_manager}</p>}
      {p?.sponsors?.length ? <p>スポンサー：{p.sponsors.join("・")}</p> : null}
      {!p?.sponsors?.length && r.shareholders.length > 0 && (
        <p>資産運用会社の株主：{r.shareholders.map((h) => `${h.name.replace(/株式会社|相互会社/g, "")}${h.pct !== null ? `（${h.pct}%）` : ""}`).join("・")}</p>
      )}
      {p?.facts?.length ? (
        <ul>
          {p.facts.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      ) : null}
      <PortfolioLine names={[r.name, ...(p?.aliases ?? [])]} />
      {p?.sources?.length ? (
        <p className="muted">
          出典：
          {p.sources.map((u, i) =>
            /^https?:\/\//.test(u) ? (
              <a key={u} href={u} target="_blank" rel="noreferrer noopener">
                [{i + 1}]
              </a>
            ) : (
              <span key={u}>{u}</span>
            ),
          )}
        </p>
      ) : null}
    </div>
  );
}
