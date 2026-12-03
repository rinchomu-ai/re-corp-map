/**
 * マンションブランド・オフィスビルブランドの一覧（REITの一覧と同じ作り。2026-12-03 ユーザー指示）
 * 列：ブランド・会社（開発・運営）・種類・地図の建物・多い地域。名前を押すと、公式の実績・始まり・シリーズ・管理会社・特徴・出典を表の上に開く
 * ブランドの決まりと数え方は src/domain/brands.ts
 */
import { useEffect, useMemo, useState } from "react";
import { href } from "../router";
import { useHintIndex } from "../components/Hints";
import { brandRows, type BrandKind, type BrandProfilesFile, type BrandRow } from "../domain/brands";

const TITLE: Record<BrandKind, string> = { mansion: "マンションブランドの一覧", office: "オフィスビルブランドの一覧" };

export function BrandListPage({ kind }: { kind: BrandKind }) {
  const hints = useHintIndex();
  const [profiles, setProfiles] = useState<BrandProfilesFile | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}data/brand-profiles.json`)
      .then((r) => (r.ok ? (r.json() as Promise<BrandProfilesFile>) : null))
      .catch(() => null)
      .then(setProfiles);
  }, []);
  useEffect(() => setOpen(null), [kind]);
  const rows = useMemo(() => {
    const list = [...hints.byCid.values()].map((b) => ({ name: b.building_label, lng: b.lng, lat: b.lat }));
    return brandRows(kind, list, profiles);
  }, [hints, kind, profiles]);
  const s = q.trim().normalize("NFKC").toLowerCase();
  const shown = s ? rows.filter((r) => `${r.brand.name} ${r.brand.company} ${r.brand.type} ${(r.profile?.grades ?? []).join(" ")}`.toLowerCase().includes(s)) : rows;
  const total = rows.reduce((n, r) => n + r.buildings, 0);
  const opened = open ? rows.find((r) => r.brand.id === open) ?? null : null;
  const toggle = (id: string) => {
    setOpen(open === id ? null : id);
    if (open !== id) document.querySelector(".page__body")?.scrollTo({ top: 0, behavior: "smooth" });
  };
  const loading = hints.byCid.size === 0;

  return (
    <div className="page" role="dialog" aria-modal="true" aria-label={TITLE[kind]}>
      <header className="page__head">
        <a className="page__back" href={href.map()} aria-label="地図に戻る">
          ← 地図
        </a>
        <h1 className="page__title">{TITLE[kind]}</h1>
      </header>
      <div className="page__body">
        <nav className="brand-list__switch" aria-label="一覧の切り替え">
          <a className={kind === "mansion" ? "is-on" : ""} href={href.brands("mansion")}>
            マンション
          </a>
          <a className={kind === "office" ? "is-on" : ""} href={href.brands("office")}>
            オフィスビル
          </a>
          <a href={href.reits()}>REIT</a>
        </nav>
        <p className="trivia__lead">
          {kind === "mansion"
            ? `マンションのブランド${rows.length}件。会社は、分譲マンションは分譲したときの開発会社（売主）、賃貸マンションは運営している会社です（今の所有者・管理会社とは限りません）。`
            : `オフィスビルのブランド${rows.length}件。会社は、そのビルを持っている・運営している会社です（売却・共有の場合があります）。`}
          「地図の建物」は、地図で会社の情報が出ている建物のうち名前がブランドに合うもの（{total.toLocaleString()}棟）で、全国の実数ではありません。名前を押すと、公式の実績・シリーズ・管理会社などを表の上に開きます。
        </p>
        <input className="trivia__search" type="search" placeholder="ブランド名・会社名で絞り込み" value={q} onChange={(e) => setQ(e.target.value)} aria-label="ブランドを絞り込む" />
        {opened && (
          <section className="reit-list__open" aria-label={`${opened.brand.name} の詳細`}>
            <div className="reit-list__open-head">
              <strong>{opened.brand.name}</strong>
              <span className="muted">（{opened.brand.company}）</span>
              <button type="button" className="btn btn--small" onClick={() => setOpen(null)}>
                閉じる
              </button>
            </div>
            <BrandDetail r={opened} />
          </section>
        )}
        {loading && <p>読み込み中…</p>}
        <div className="reit-grid" role="table" aria-label={TITLE[kind]}>
          <div className="reit-grid__col reit-grid__col--name" role="rowgroup">
            <div className="reit-grid__head" role="columnheader">
              ブランド
            </div>
            {shown.map((r) => (
              <div key={r.brand.id} className="reit-grid__cell" role="cell">
                <button type="button" className={`reit-list__name ${open === r.brand.id ? "is-open" : ""}`} aria-expanded={open === r.brand.id} onClick={() => toggle(r.brand.id)}>
                  {r.brand.name}
                </button>
              </div>
            ))}
          </div>
          <div className="reit-grid__col reit-grid__col--group" role="rowgroup">
            <div className="reit-grid__head" role="columnheader">
              {kind === "mansion" ? "開発・運営" : "所有・運営"}
            </div>
            {shown.map((r) => (
              <div key={r.brand.id} className="reit-grid__cell" role="cell">
                {r.brand.company}
              </div>
            ))}
          </div>
          {kind === "mansion" && (
            <div className="reit-grid__col" role="rowgroup">
              <div className="reit-grid__head" role="columnheader">
                種類
              </div>
              {shown.map((r) => (
                <div key={r.brand.id} className="reit-grid__cell" role="cell">
                  {r.brand.type}
                </div>
              ))}
            </div>
          )}
          <div className="reit-grid__col reit-grid__col--num" role="rowgroup">
            <div className="reit-grid__head" role="columnheader">
              地図の建物
            </div>
            {shown.map((r) => (
              <div key={r.brand.id} className="reit-grid__cell" role="cell">
                {r.buildings ? `${r.buildings.toLocaleString()}棟` : "—"}
              </div>
            ))}
          </div>
          <div className="reit-grid__col" role="rowgroup">
            <div className="reit-grid__head" role="columnheader">
              公式の実績
            </div>
            {shown.map((r) => (
              <div key={r.brand.id} className="reit-grid__cell" role="cell">
                {r.profile?.official_count || <span className="muted">—</span>}
              </div>
            ))}
          </div>
          <div className="reit-grid__col" role="rowgroup">
            <div className="reit-grid__head" role="columnheader">
              多い地域
            </div>
            {shown.map((r) => (
              <div key={r.brand.id} className="reit-grid__cell" role="cell">
                {r.areas.length ? r.areas.map(([a, n]) => `${a.replace(/（.*）/, "")} ${n}`).join("・") : <span className="muted">—</span>}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function BrandDetail({ r }: { r: BrandRow }) {
  const p = r.profile;
  return (
    <div className="reit-list__detail small">
      <p>
        {r.brand.type === "分譲" ? "分譲マンション" : r.brand.type === "賃貸" ? "賃貸マンション" : "オフィスビル"}・{r.brand.role}：{r.brand.company}
        {r.brand.type === "分譲" && <span className="muted">（分譲したときの会社。今の所有者・管理会社ではない）</span>}
      </p>
      {p?.launched && <p>始まり：{p.launched}</p>}
      {p?.official_count && <p>公式の実績：{p.official_count}</p>}
      {p?.grades?.length ? <p>シリーズ：{p.grades.join("・")}</p> : null}
      {p?.management && <p>{r.brand.type === "分譲" ? "主な管理会社" : "運営・管理"}：{p.management}</p>}
      {p?.facts?.length ? (
        <ul>
          {p.facts.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      ) : null}
      <p>
        地図の建物：{r.buildings.toLocaleString()}棟
        {r.areas.length > 0 && `（${r.areas.map(([a, n]) => `${a} ${n}棟`).join("・")}）`}
        {r.examples.length > 0 && <span className="muted">　例：{r.examples.join("・")}</span>}
      </p>
      {p?.official_url && (
        <p>
          <a href={p.official_url} target="_blank" rel="noreferrer noopener">
            公式ページ
          </a>
        </p>
      )}
      {p?.sources?.length ? (
        <p className="muted">
          出典：
          {p.sources.map((u, i) => (
            <a key={u} href={u} target="_blank" rel="noreferrer noopener">
              [{i + 1}]
            </a>
          ))}
        </p>
      ) : (
        <p className="muted">公式の情報はまだ調べていません。</p>
      )}
    </div>
  );
}
