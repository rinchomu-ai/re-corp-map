/**
 * 豆知識（動画内の発言・未確認）。建物カードの欄と、一覧画面
 * データは public/data/trivia.json を1回だけ読む
 */
import { versioned } from "../data/dataVersion";
import { useBuildingOverride } from "../data/overrides";
import { useEffect, useMemo, useState } from "react";
import { buildTriviaIndex, normCid, videoAt, type TriviaFile, type TriviaItem } from "../domain/trivia";
import { href } from "../router";
import { useReitProfiles } from "./ReitProfile";

let filePromise: Promise<TriviaFile | null> | null = null;
function loadTrivia() {
  filePromise ??= fetch(versioned(`${import.meta.env.BASE_URL}data/trivia.json`))
    .then((r) => (r.ok ? (r.json() as Promise<TriviaFile>) : null))
    .catch(() => null);
  return filePromise;
}
/** テスト用 */
export function resetTriviaForTest() {
  filePromise = null;
}

export function useTriviaFile(): TriviaFile | null {
  const [f, setF] = useState<TriviaFile | null>(null);
  useEffect(() => {
    let alive = true;
    loadTrivia().then((x) => alive && setF(x));
    return () => {
      alive = false;
    };
  }, []);
  return f;
}

function TriviaSource({ file, it }: { file: TriviaFile; it: TriviaItem }) {
  const v = file.videos[it.video];
  if (!v) return null;
  if (v.kind === "report")
    return (
      <span className="trivia__src">
        利用者の指摘から・照らした資料：
        <a href={v.url} target="_blank" rel="noopener noreferrer">
          {v.title}
        </a>
      </span>
    );
  return (
    <span className="trivia__src">
      出典：
      <a href={videoAt(v, it.t)} target="_blank" rel="noopener noreferrer">
        動画「{v.title}」{it.t}〜
      </a>
    </span>
  );
}

/** 建物カード・詳細ページの豆知識欄。cid は "way/123" または "osm:way/123" */
export function TriviaSection({ cid }: { cid: string | null | undefined }) {
  const file = useTriviaFile();
  const idx = useMemo(() => buildTriviaIndex(file), [file]);
  const items = cid ? idx.get(normCid(cid)) : undefined;
  // 指摘で入れた細かい詳細・豆知識（2026-12-03 ユーザー指示「豆知識は細かい詳細として追加して」）
  const notes = useBuildingOverride(cid)?.notes ?? [];
  if (!file || !items?.length) return notes.length ? <OverrideNotes notes={notes} /> : null;
  return (
    <>
    {notes.length > 0 && <OverrideNotes notes={notes} />}
    <div className="trivia" aria-label="豆知識">
      <div className="trivia__head">
        <span>豆知識</span>
        <span className="trivia__tag">{items.some((it) => file.videos[it.video]?.kind === "report") ? "動画内の発言・利用者の指摘／未確認" : "動画内の発言・未確認"}</span>
      </div>
      <ul className="trivia__list">
        {items.map((it) => (
          <li key={it.id}>
            {it.text}
            <TriviaSource file={file} it={it} />
          </li>
        ))}
      </ul>
      <a className="trivia__all" href={href.trivia()}>
        豆知識の一覧
      </a>
    </div>
    </>
  );
}

/** 指摘で入れた細かい詳細・豆知識 */
function OverrideNotes({ notes }: { notes: string[] }) {
  return (
    <div className="trivia" aria-label="細かい詳細">
      <div className="trivia__head">
        <span>細かい詳細・豆知識</span>
        <span className="trivia__tag">利用者の指摘から</span>
      </div>
      <ul className="trivia__list">
        {notes.map((n, i) => (
          <li key={i}>{n}</li>
        ))}
      </ul>
    </div>
  );
}

/** 豆知識の一覧画面（動画ごと） */
export function TriviaListPage() {
  const file = useTriviaFile();
  const [q, setQ] = useState("");
  const groups = useMemo(() => {
    if (!file) return [];
    const s = q.trim();
    const hit = (it: TriviaItem) => !s || it.name.includes(s) || it.text.includes(s);
    return Object.entries(file.videos)
      .sort((a, b) => b[1].added_at.localeCompare(a[1].added_at))
      .map(([id, v]) => ({ id, v, items: file.items.filter((it) => it.video === id && hit(it)) }))
      .filter((g) => g.items.length);
  }, [file, q]);
  const total = file?.items.length ?? 0;
  return (
    <div className="page" role="dialog" aria-modal="true" aria-label="豆知識の一覧">
      <header className="page__head">
        <a className="page__back" href={href.map()} aria-label="地図に戻る">
          ← 地図
        </a>
        <h1 className="page__title">豆知識の一覧</h1>
      </header>
      <div className="page__body">
        <p className="trivia__lead">
          動画で語られた建物の話と利用者の指摘を、出どころごとにまとめています（{total}件）。どれも<strong>動画内の発言か利用者の指摘で、内容は確認していません</strong>。出典の時刻から動画で確かめられます。
        </p>
        <input className="trivia__search" type="search" placeholder="建物名・言葉で絞り込み" value={q} onChange={(e) => setQ(e.target.value)} aria-label="豆知識を絞り込む" />
        {!file && <p>読み込み中…</p>}
        {file && !groups.length && <p>該当する動画の豆知識はありません。</p>}
        {groups.map(({ id, v, items }) => (
          <section key={id} className="trivia__group">
            <h2>
              <a href={v.url} target="_blank" rel="noopener noreferrer">
                {v.title}
              </a>
            </h2>
            <ul className="trivia__rows">
              {items.map((it) => (
                <li key={it.id}>
                  <div className="trivia__name">
                    {it.cids.length ? (
                      it.cids.length === 1 ? (
                        <a href={href.national(normCid(it.cids[0]))}>{it.name}</a>
                      ) : (
                        <>
                          {it.name}
                          {it.cids.map((c, i) => (
                            <a key={c} className="trivia__bld" href={href.national(normCid(c))}>
                              建物{i + 1}
                            </a>
                          ))}
                        </>
                      )
                    ) : (
                      <>
                        {it.name}
                        <span className="trivia__unplaced">地図の建物は未特定</span>
                      </>
                    )}
                  </div>
                  <div>{it.text}</div>
                  <TriviaSource file={file!} it={it} />
                </li>
              ))}
            </ul>
          </section>
        ))}
        <ReitTrivia q={q} />
      </div>
    </div>
  );
}

/** 豆知識の一覧の「REITの話」：REIT の名前の移り変わり・スポンサー交代・設立の経緯（data/curated/reit-profiles.json。2026-12-02 ユーザー指示） */
function ReitTrivia({ q }: { q: string }) {
  const file = useReitProfiles();
  const s = q.trim();
  const rows = Object.entries(file?.reits ?? {})
    .map(([name, p]) => ({ name, p, facts: (p.facts ?? []).filter((f) => !s || f.includes(s) || name.includes(s) || (p.group ?? "").includes(s)) }))
    .filter((r) => r.facts.length);
  if (!rows.length) return null;
  return (
    <section className="trivia__group">
      <h2>REITの話（名前の移り変わり・スポンサー・経緯）</h2>
      <ul className="trivia__rows">
        {rows.map(({ name, p, facts }) => (
          <li key={name}>
            <div className="trivia__name">
              <a href={href.reits()}>{name}</a>
              {p.group && <span className="muted">（{[p.country, p.group].filter(Boolean).join("・")}）</span>}
            </div>
            <ul>
              {facts.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
