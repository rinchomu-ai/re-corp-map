/**
 * REIT（投資法人）の一覧：名前・証券コード・何系か（スポンサー）・状態・地図の物件数を並べ、名前を押すと詳細を表の上に開く
 * （2026-12-02 ユーザー指示「REITの情報を名前と何系なのかを書くような一覧ページ」「上場なら証券コードも」）
 *
 * - 何系か：data/curated/reit-profiles.json（利用者が調べた内容）> 会社名の補足（company-notes）> 資産運用会社の最大株主（reit-sponsors）
 * - 証券コード：利用者が調べた内容 > 東証上場銘柄一覧（data/curated/reit-codes.json）。上場銘柄一覧にあれば「上場」
 * - 並べる REIT：詳細のある REIT ＋ 株主の表がある REIT ＋ 上場している REIT ＋ 地図に物件がある REIT（物件の多い順）
 * - 表の作り：列ごとに縦に並べ、REIT名・何系かの列は列全体をまとめて左右に動かせる（列の間は空けない。2026-12-02 ユーザー指摘）
 */
import { useEffect, useMemo, useState } from "react";
import { href } from "../router";
import { useHintIndex } from "../components/Hints";
import { useCompanyNoteIndex } from "../components/CompanyNotes";
import { PortfolioLine } from "../components/ReitProfile";
import { abbrOf, formatNote, normalizeCompany } from "../domain/companyNotes";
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
  /** 東証に上場している REIT の証券コード（名前 → コード） */
  listed_codes?: Record<string, string>;
  listed_codes_source?: string;
  listed_codes_checked_at?: string;
}

const STATUS_LABEL: Record<NonNullable<ReitProfile["status"]>, string> = { listed: "上場", private: "私募", merged: "合併で消滅", delisted: "上場廃止" };

export interface ReitRow {
  name: string;
  group: string;
  status: string;
  code: string;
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
    if (!r) byKey.set(k, (r = { name: keyOf(name).normalize("NFKC"), group: "", status: "", code: "", buildings: 0, profile: null, shareholders: [], asset_manager: null }));
    return r;
  };
  for (const [name, p] of Object.entries(profiles?.reits ?? {})) {
    const r = row(name);
    r.profile = p;
    r.group = [p.country, p.group].filter(Boolean).join("・");
    r.status = p.status ? STATUS_LABEL[p.status] : "";
    r.code = p.code ?? "";
    r.asset_manager = p.asset_manager ?? null;
  }
  for (const [name, s] of Object.entries(sponsors?.reits ?? {})) {
    const r = row(name);
    if (!r.shareholders.length) r.shareholders = s.shareholders;
    r.asset_manager ??= s.asset_manager;
  }
  // 東証上場銘柄一覧にある REIT は「上場」と証券コード（インフラファンドは REIT ではないので一覧には足さない）
  for (const [name, code] of Object.entries(profiles?.listed_codes ?? {})) {
    if (/インフラ/.test(name)) continue;
    const r = row(name);
    r.code ||= code;
    if (!r.status) r.status = "上場";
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
  const s = q.trim().normalize("NFKC");
  const shown = s ? rows.filter((r) => r.name.includes(s) || (abbrOf(r.name) ?? "").includes(s.toUpperCase()) || r.group.includes(s) || r.code.includes(s) || (r.profile?.aliases ?? []).some((a) => a.includes(s))) : rows;
  const withGroup = rows.filter((r) => r.group).length;
  const listed = rows.filter((r) => r.code).length;
  const opened = open ? rows.find((r) => r.name === open) ?? null : null;
  const toggle = (name: string) => {
    setOpen(open === name ? null : name);
    if (open !== name) document.querySelector(".page__body")?.scrollTo({ top: 0, behavior: "smooth" });
  };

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
          REIT（投資法人）{rows.length}件。上場している{listed}件は証券コード、{withGroup}件はスポンサー（何系か）が分かっています。名前を押すと、資産運用会社・スポンサー・経緯・所有の傾向を表の上に開きます。「地図の物件」は地図で所有者として出ている建物の数です。
        </p>
        <input className="trivia__search" type="search" placeholder="REIT名・略称・スポンサー・証券コードで絞り込み" value={q} onChange={(e) => setQ(e.target.value)} aria-label="REITを絞り込む" />
        {opened && (
          <section className="reit-list__open" aria-label={`${opened.name} の詳細`}>
            <div className="reit-list__open-head">
              <strong>{opened.name}</strong>
              {opened.code && <span className="muted">（証券コード {opened.code}）</span>}
              <button type="button" className="btn btn--small" onClick={() => setOpen(null)}>
                閉じる
              </button>
            </div>
            <ReitDetail r={opened} />
          </section>
        )}
        {!profiles && !sponsors && <p>読み込み中…</p>}
        <div className="reit-grid" role="table" aria-label="REITの一覧">
          <div className="reit-grid__col reit-grid__col--name" role="rowgroup">
            <div className="reit-grid__head" role="columnheader">
              REIT
            </div>
            {shown.map((r) => (
              <div key={r.name} className="reit-grid__cell" role="cell">
                <button type="button" className={`reit-list__name ${open === r.name ? "is-open" : ""}`} aria-expanded={open === r.name} onClick={() => toggle(r.name)}>
                  {r.name}
                  {abbrOf(r.name) && `（${abbrOf(r.name)}）`}
                </button>
              </div>
            ))}
          </div>
          <div className="reit-grid__col reit-grid__col--code" role="rowgroup">
            <div className="reit-grid__head" role="columnheader">
              コード
            </div>
            {shown.map((r) => (
              <div key={r.name} className="reit-grid__cell" role="cell">
                {r.code || <span className="muted">—</span>}
              </div>
            ))}
          </div>
          <div className="reit-grid__col reit-grid__col--group" role="rowgroup">
            <div className="reit-grid__head" role="columnheader">
              何系か
            </div>
            {shown.map((r) => (
              <div key={r.name} className="reit-grid__cell" role="cell">
                {r.group || <span className="muted">不明</span>}
              </div>
            ))}
          </div>
          <div className="reit-grid__col" role="rowgroup">
            <div className="reit-grid__head" role="columnheader">
              状態
            </div>
            {shown.map((r) => (
              <div key={r.name} className="reit-grid__cell" role="cell">
                {r.status || <span className="muted">非上場</span>}
              </div>
            ))}
          </div>
          <div className="reit-grid__col reit-grid__col--num" role="rowgroup">
            <div className="reit-grid__head" role="columnheader">
              地図の物件
            </div>
            {shown.map((r) => (
              <div key={r.name} className="reit-grid__cell" role="cell">
                {r.buildings ? `${r.buildings.toLocaleString()}棟` : "—"}
              </div>
            ))}
          </div>
        </div>
        {profiles?.listed_codes_source && (
          <p className="muted small">
            証券コードは
            <a href={profiles.listed_codes_source} target="_blank" rel="noreferrer noopener">
              日本取引所グループの東証上場銘柄一覧
            </a>
            （{profiles.listed_codes_checked_at}取得）から。一覧にないREITは「非上場」（私募・合併で消滅・上場廃止を含む）と出しています。
          </p>
        )}
      </div>
    </div>
  );
}

function ReitDetail({ r }: { r: ReitRow }) {
  const p = r.profile;
  return (
    <div className="reit-list__detail small">
      {r.group && <p>何系か：{r.group}</p>}
      {p?.aliases?.length ? <p>名前の移り変わり：{[...p.aliases, r.name].join(" → ")}</p> : null}
      {r.asset_manager && <p>資産運用会社：{r.asset_manager}</p>}
      {p?.sponsors?.length ? <p>スポンサー：{p.sponsors.join("・")}</p> : null}
      {r.shareholders.length > 0 && (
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
