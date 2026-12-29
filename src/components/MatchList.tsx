import { useEffect, useMemo, useState } from "react";
import { useListHeights } from "../data/listHeights";
import { formatListHeight, sortByHeight } from "../domain/listHeight";
import { formatDistance, type MatchRow } from "../domain/matchList";
import { href } from "../router";

/** 最初に出す件数と「もっと見る」で増やす件数 */
export const LIST_PAGE = 30;

interface Props {
  rows: MatchRow[];
  /** 会社が変わったら畳み具合・表示件数を戻すためのキー */
  resetKey: string;
  /** 現在地が分かっていて、行が近い順に並んでいるか */
  byDistance: boolean;
  /** 「近い順」を押したとき、現在地がまだなら取りに行く（ブラウザが許可を聞く）。取れたら true */
  onAskHere?: () => Promise<boolean>;
  selectedKey?: string | null;
  onPick: (row: MatchRow) => void;
  /** 畳んだ一覧を開いたとき（スマホ幅で概要カードと重ならないよう閉じるため）。narrow = スマホ幅か */
  onExpand?: (narrow: boolean) => void;
  /** 地図上の建物ID（"way/123"）。高さを引くため */
  cidOf?: (row: MatchRow) => string | undefined;
  /** 会社データを読んでいる途中か（件数がまだ増える） */
  loading?: boolean;
  /** 一覧の最後に出すもの（無料プランで件数を切ったときの案内など） */
  footer?: React.ReactNode;
}

function isNarrow(): boolean {
  try {
    return !!window.matchMedia?.("(max-width: 899px)").matches;
  } catch {
    return false;
  }
}

/** 絞り込み中に強調されている建物の一覧。行をタップすると地図がその建物へ移動して選択する */
export function MatchList({ rows, resetKey, byDistance, selectedKey, onPick, onExpand, onAskHere, cidOf = (r) => r.cid, loading = false, footer }: Props) {
  const [open, setOpen] = useState(true);
  const [shown, setShown] = useState(LIST_PAGE);
  /** 利用者が選んだ並べ方（まだなら null）。会社を変えてもそのまま */
  const [chosen, setChosen] = useState<"near" | "height" | null>(null);
  /** 現在地を聞いている途中・使えなかった */
  const [asking, setAsking] = useState<"wait" | "failed" | null>(null);
  // 現在地が分からない間は、近い順を選んでいても高さ順で出す
  const byHeight = chosen === "height" || !byDistance;
  const heights = useListHeights(byHeight);
  useEffect(() => {
    setShown(LIST_PAGE);
    setOpen(true);
  }, [resetKey]);

  function pick(r: MatchRow) {
    onPick(r);
    // スマホ幅では、選んだら一覧を畳んで地図と概要カードを見せる
    if (isNarrow()) setOpen(false);
  }
  function toggle() {
    if (!open) onExpand?.(isNarrow());
    setOpen(!open);
  }

  const heightOf = typeof heights === "function" ? heights : null;
  const tall = byHeight && heightOf;
  const sorted = useMemo(() => (tall ? sortByHeight(rows, (r) => tall(cidOf(r))) : rows), [rows, byHeight, heights]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = sorted.slice(0, shown);
  const sortBy = (h: boolean) => {
    setChosen(h ? "height" : "near");
    setShown(LIST_PAGE);
    setAsking(null);
    if (h || byDistance) return;
    setAsking("wait");
    void (onAskHere?.() ?? Promise.resolve(false)).then((ok) => setAsking(ok ? null : "failed"));
  };

  return (
    <section className={`matchlist ${open ? "matchlist--open" : ""}`} aria-label="強調されている建物の一覧">
      <button className="matchlist__toggle" aria-expanded={open} onClick={toggle}>
        <span>
          建物の一覧 <strong>{rows.length}棟</strong>
          {loading && <small>（読み込み中・まだ増えます）</small>}
        </span>
        <span className="matchlist__chev" aria-hidden="true">
          {open ? "▲ 閉じる" : "▼ 開く"}
        </span>
      </button>
      {open && (
        <>
          {rows.length > 0 && (
            <>
              <div className="matchlist__sort" role="group" aria-label="並べ方">
                <button aria-pressed={!byHeight} onClick={() => sortBy(false)}>
                  現在地から近い順
                </button>
                <button aria-pressed={byHeight} onClick={() => sortBy(true)}>
                  高さ順
                </button>
              </div>
              <div className="matchlist__note" role="status">
                {asking === "wait" && "現在地を確認しています…"}
                {asking === "failed" && "現在地が使えないため、高さ順で出しています。使うには、ブラウザの設定でこのサイトの位置情報を許可してください"}
                {!asking &&
                  (byHeight && heights === "loading"
                    ? "高さを読み込み中…"
                    : byHeight && heights === "error"
                      ? "高さを読めませんでした。もう一度開き直してください"
                      : `${byHeight ? "高い順（高さ不明は最後）" : "現在地から近い順"}・タップでその建物へ移動`)}
              </div>
            </>
          )}
          {rows.length === 0 ? (
            <div className="matchlist__empty">該当する建物はありません</div>
          ) : (
            <ul className="matchlist__list">
              {visible.map((r) => {
                const body = (
                  <>
                    <span className="matchlist__name">
                      {r.label}
                      
                    </span>
                    <span className="matchlist__meta">
                      <span className="matchlist__roles">{r.roles.join("・")}</span>
                      <span className="matchlist__dist">{tall ? formatListHeight(tall(cidOf(r))) : formatDistance(r.distanceKm)}</span>
                    </span>
                  </>
                );
                const canFly = r.fid !== undefined || (r.cid !== undefined && r.lng !== null && r.lat !== null);
                return (
                  <li key={r.key}>
                    {canFly ? (
                      <button className={`matchlist__row ${selectedKey === r.key ? "matchlist__row--on" : ""}`} onClick={() => pick(r)}>
                        {body}
                      </button>
                    ) : r.buildingId ? (
                      <a className="matchlist__row" href={href.building(r.buildingId)} title="地図上の形状がないため、詳細ページを開きます">
                        {body}
                      </a>
                    ) : (
                      <div className="matchlist__row matchlist__row--off" title="位置が分からないため地図では示せません">
                        {body}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {rows.length > shown && (
            <button className="matchlist__more" onClick={() => setShown((n) => n + LIST_PAGE)}>
              もっと見る（残り {rows.length - shown}棟）
            </button>
          )}
          {footer}
        </>
      )}
    </section>
  );
}
