/**
 * 管理ページの「名前のない建物」タブ（2026-11-30 ユーザー指示・優先度高）
 * - 建物の名前がなく、中の施設から「〇〇が入る建物」と呼んでいる建物の一覧（public/data/admin/poi-only.json。scripts/poi-only-list.ts で作る）
 * - 名前を反映した建物（指摘や修正で建物名が入ったもの）は一覧から外す
 * - 呼び名で探せる。中の施設の数でしぼれる。建物を開いて「誤りを指摘」から名前を入れる
 */
import { useEffect, useMemo, useState } from "react";
import { useNamedOverrideKeys } from "../data/overrides";
import { href } from "../router";
import { NameInline } from "../components/NameInline";

export const POI_ONLY_URL = `${import.meta.env.BASE_URL}data/admin/poi-only.json`;
type Row = [cid: string, label: string, pois: number, lng: number | null, lat: number | null];
const PAGE = 100;

/** 一覧の読み込み（タブの頭の件数にも使う） */
let cache: Promise<{ count: number; rows: Row[] } | null> | null = null;
export function loadPoiOnly() {
  cache ??= fetch(POI_ONLY_URL)
    .then((r) => (r.ok ? (r.json() as Promise<{ count: number; rows: Row[] }>) : null))
    .catch(() => null);
  return cache;
}

/** 名前を反映した建物を除いて、しぼり込む */
export function filterPoiOnly(rows: Row[], named: Set<string>, q: string, minPois: number): Row[] {
  const needle = q.trim().normalize("NFKC").toLowerCase();
  return rows.filter((r) => !named.has(r[0]) && r[2] >= minPois && (!needle || r[1].normalize("NFKC").toLowerCase().includes(needle)));
}

export function usePoiOnlyCount(): number | null {
  const named = useNamedOverrideKeys();
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    let alive = true;
    void loadPoiOnly().then((j) => alive && setRows(j?.rows ?? null));
    return () => {
      alive = false;
    };
  }, []);
  return rows ? rows.filter((r) => !named.has(r[0])).length : null;
}

export function PoiOnlyPanel() {
  const named = useNamedOverrideKeys();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState("");
  const [minPois, setMinPois] = useState(1);
  const [page, setPage] = useState(0);
  useEffect(() => {
    let alive = true;
    void loadPoiOnly().then((j) => {
      if (!alive) return;
      if (j) setRows(j.rows);
      else setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, []);
  const list = useMemo(() => (rows ? filterPoiOnly(rows, named, q, minPois) : []), [rows, named, q, minPois]);
  useEffect(() => setPage(0), [q, minPois]);
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const shown = list.slice(page * PAGE, page * PAGE + PAGE);

  return (
    <section aria-label="名前のない建物">
      <p className="muted small">
        建物の名前がなく、中の施設から「〇〇が入る建物」と呼んでいる建物です。建物を開いて「誤りを指摘」から建物名を入れて反映すると、この一覧から消えます。
      </p>
      {failed && <p className="account__err">一覧を読み込めませんでした。</p>}
      {!rows ? (
        !failed && <p className="muted">読み込み中…</p>
      ) : (
        <>
          <div className="admin__toolbar">
            <input type="search" value={q} placeholder="呼び名で探す（例：ローソン）" aria-label="呼び名で探す" onChange={(e) => setQ(e.target.value)} />
            <label>
              中の施設{" "}
              <select value={minPois} aria-label="中の施設の数" onChange={(e) => setMinPois(Number(e.target.value))}>
                <option value={1}>1件以上</option>
                <option value={2}>2件以上</option>
                <option value={3}>3件以上</option>
                <option value={5}>5件以上</option>
              </select>
            </label>
          </div>
          <p className="admin__count">
            {list.length.toLocaleString()}件{list.length !== rows.length && `（全部で${rows.filter((r) => !named.has(r[0])).length.toLocaleString()}件）`}
          </p>
          <div className="admin__scroll">
            <table className="admin-table admin-table--left">
              <thead>
                <tr>
                  <th>いまの呼び名</th>
                  <th>中の施設</th>
                  <th>建物</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r[0]}>
                    <td>{r[1]}</td>
                    <td>{r[2]}件</td>
                    <td>
                      <a href={href.sel(r[0], r[3], r[4])}>開く</a>
                      <NameInline cid={r[0]} currentLabel={r[1]} />
                      {r[3] != null && r[4] != null && (
                        <>
                          {" ・ "}
                          <a href={`https://www.google.com/maps/search/?api=1&query=${r[4]},${r[3]}`} target="_blank" rel="noreferrer noopener">
                            地図で見る
                          </a>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div className="admin__action-row">
              <button className="btn" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                前の{PAGE}件
              </button>
              <span className="muted small">
                {page + 1} / {pages}
              </span>
              <button className="btn" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>
                次の{PAGE}件
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
