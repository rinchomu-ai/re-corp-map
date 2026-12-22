/** 計画中・工事中の建物の一覧（public/data/planned.json）。名前は「（予定）」付き、竣工・高さ・階数も予定 */
import { versioned } from "../data/dataVersion";
import { useEffect, useState } from "react";
import { href } from "../router";

type Props = {
  id: string;
  name: string;
  completion: string;
  h: number;
  levels: number | null;
  developer: string;
  designer: string;
  general_contractor: string;
  source_urls: string[];
  note: string;
  confidence: string;
};

export function PlannedListPage() {
  const [rows, setRows] = useState<Props[] | null>(null);
  useEffect(() => {
    fetch(versioned(`${import.meta.env.BASE_URL}data/planned.json`))
      .then((r) => (r.ok ? r.json() : { features: [] }))
      .catch(() => ({ features: [] }))
      .then((j: { features: { properties: Props }[] }) => setRows(j.features.map((f) => f.properties)));
  }, []);
  return (
    <div className="page" role="dialog" aria-modal="true" aria-label="計画中・工事中の建物の一覧">
      <header className="page__head">
        <a className="page__back" href={href.map()} aria-label="地図に戻る">
          ← 地図
        </a>
        <h1 className="page__title">計画中・工事中の建物の一覧</h1>
      </header>
      <div className="page__body">
        <p className="trivia__lead">
          まだ地図に形がない計画中・工事中の建物です。地図では青い半透明の立体＋点線で出ます。名前・竣工・高さ・階数はすべて予定で、形と位置はおおまかです（確度は「未確認」）。検索欄で名前を入れると、その場所へ移動できます。
        </p>
        {rows === null ? (
          <p className="muted">読み込み中…</p>
        ) : rows.length === 0 ? (
          <p className="muted">登録はまだありません。</p>
        ) : (
          <div className="reit-list__wrap">
            <table className="reit-list">
              <thead>
                <tr>
                  <th>建物（予定）</th>
                  <th>竣工</th>
                  <th>高さ</th>
                  <th>階数</th>
                  <th>事業者</th>
                  <th>設計</th>
                  <th>施工</th>
                  <th>確度</th>
                  <th>出典</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} title={r.note}>
                    <td>{r.name}</td>
                    <td>{r.completion}</td>
                    <td>{r.h > 0 ? `約${Math.round(r.h)}m（予定）` : "—"}</td>
                    <td>{r.levels ? `地上${r.levels}階（予定）` : "—"}</td>
                    <td>{r.developer || "—"}</td>
                    <td>{r.designer || "—"}</td>
                    <td>{r.general_contractor || "—"}</td>
                    <td>{r.confidence}</td>
                    <td>
                      {r.source_urls.map((u, i) => (
                        <a key={u} href={u} target="_blank" rel="noopener noreferrer">
                          {i + 1}{" "}
                        </a>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
