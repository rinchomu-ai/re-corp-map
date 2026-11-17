import { useEffect, useState } from "react";
import { formatDistance, type MatchRow } from "../domain/matchList";
import { href } from "../router";

/** 最初に出す件数と「もっと見る」で増やす件数 */
export const LIST_PAGE = 30;

interface Props {
  rows: MatchRow[];
  /** 会社が変わったら畳み具合・表示件数を戻すためのキー */
  resetKey: string;
  /** 地図の中心から近い順か（中心が分からないときは false） */
  byDistance: boolean;
  selectedKey?: string | null;
  onPick: (row: MatchRow) => void;
  /** 畳んだ一覧を開いたとき（スマホ幅で概要カードと重ならないよう閉じるため）。narrow = スマホ幅か */
  onExpand?: (narrow: boolean) => void;
}

function isNarrow(): boolean {
  try {
    return !!window.matchMedia?.("(max-width: 899px)").matches;
  } catch {
    return false;
  }
}

/** 絞り込み中に強調されている建物の一覧。行をタップすると地図がその建物へ移動して選択する */
export function MatchList({ rows, resetKey, byDistance, selectedKey, onPick, onExpand }: Props) {
  const [open, setOpen] = useState(true);
  const [shown, setShown] = useState(LIST_PAGE);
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

  const unverified = rows.filter((r) => !r.verified).length;
  const visible = rows.slice(0, shown);

  return (
    <section className={`matchlist ${open ? "matchlist--open" : ""}`} aria-label="強調されている建物の一覧">
      <button className="matchlist__toggle" aria-expanded={open} onClick={toggle}>
        <span>
          建物の一覧 <strong>{rows.length}棟</strong>
          {unverified > 0 && <small>（うち未検証 {unverified}）</small>}
        </span>
        <span className="matchlist__chev" aria-hidden="true">
          {open ? "▲ 閉じる" : "▼ 開く"}
        </span>
      </button>
      {open && (
        <>
          {rows.length > 0 && <div className="matchlist__note">{byDistance ? "地図の中心から近い順" : "名前順"}・タップでその建物へ移動</div>}
          {rows.length === 0 ? (
            <div className="matchlist__empty">該当する建物はありません</div>
          ) : (
            <ul className="matchlist__list">
              {visible.map((r) => {
                const body = (
                  <>
                    <span className="matchlist__name">
                      {r.label}
                      {!r.verified && <span className="tag-unverified">未検証</span>}
                    </span>
                    <span className="matchlist__meta">
                      <span className="matchlist__roles">{r.roles.join("・")}</span>
                      <span className="matchlist__dist">{formatDistance(r.distanceKm)}</span>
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
        </>
      )}
    </section>
  );
}
