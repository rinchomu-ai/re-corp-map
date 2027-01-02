/**
 * 色の見方（旧「不動産会社の色」の常時表示と「凡例」ボタンを1つにまとめたもの）
 *
 * - 最初から開いておく（ユーザー判断）。ただし地図を隠さないよう、会社の色だけを小さく2列で出す
 * - 判定の説明と「ほかの色」（選択中・企業情報なし など）は「くわしく」を押したときだけ
 * - × で畳むと色見本の帯つきの小さなボタンになる。開閉は端末に覚えさせる
 */
import { useState } from "react";
import {
  FILTER_HIGHLIGHT_COLOR,
  HINT_MATCH_COLOR,
  INFO_COLOR,
  NAMED_COLOR,
  NEUTRAL_VERIFIED_COLOR,
  NON_TARGET_COLOR,
  SELECTED_COLOR,
  UNVERIFIED_COLOR,
  type MapMode,
} from "../domain/logic";
import { MAJOR_COMPANIES, MAJOR_GCS, OTHER_COMPANY_COLOR } from "../domain/companyColors";
import { DEVELOPER_RANKS, RANK_OTHER_COLOR } from "../domain/developerRanks";
import { href } from "../router";

/** 持ち主・開発・運営の会社が分からず、会社の色が付かない建物 */
const INFO_LABEL = "持ち主は未確認（テナント・施工会社などだけ判明）";

const STORE_KEY = "colorkey-open-v2"; // 既定を「開く」に変えたので、前の版で覚えた開閉は使わない

function initialOpen(): boolean {
  try {
    const v = localStorage.getItem(STORE_KEY);
    if (v === "1") return true;
    if (v === "0") return false;
  } catch {
    /* 保存できない環境では既定に従う */
  }
  return true;
}

function Swatch({ color, className = "" }: { color?: string; className?: string }) {
  return <span className={`swatch ${className}`} style={color ? { background: color } : undefined} aria-hidden="true" />;
}

export function ColorKey({
  mode,
  colorByGc,
  colorByRank,
  onRank,
  hintsActive,
}: {
  mode: MapMode["kind"];
  colorByGc: boolean;
  /** 売上ランク6色で塗っている */
  colorByRank: boolean;
  onRank: (v: boolean) => void;
  hintsActive: boolean;
}) {
  const [open, setOpen] = useState(initialOpen);
  const [more, setMore] = useState(false);
  const toggle = () =>
    setOpen((v) => {
      try {
        localStorage.setItem(STORE_KEY, v ? "0" : "1");
      } catch {
        /* 無視 */
      }
      return !v;
    });

  const companyColoring = hintsActive && mode === "normal";
  const majors = colorByGc ? MAJOR_GCS : MAJOR_COMPANIES;

  // 会社の色が付かないベージュの建物（約3分の1）の意味を、いつも見える所に出す（2027-01-01 利用者の指摘「情報あるのに色がない」）
  const infoKey = (
    <p className="colorkey__info">
      <Swatch color={INFO_COLOR} />
      {colorByGc ? "施工会社は未確認（ほかの情報あり）" : INFO_LABEL}
    </p>
  );

  const constructionKey = (
    <p className="colorkey__info">
      <Swatch className="swatch--construction" />
      工事中・建設予定の場所（斜めしま）
    </p>
  );

  return (
    <aside className={`colorkey ${open ? "colorkey--open" : ""}`} aria-label="色の見方">
      <button className="colorkey__toggle" aria-expanded={open} onClick={toggle}>
        <span className="colorkey__label">色の見方</span>
        {!open && companyColoring && (
          <span className="colorkey__strip" aria-hidden="true">
            {(colorByRank ? DEVELOPER_RANKS : majors.slice(0, 6)).map((m) => (
              <span key={m.key} style={{ background: m.color }} />
            ))}
          </span>
        )}
        <span className="colorkey__chev" aria-hidden="true">
          {open ? "×" : "▴"}
        </span>
      </button>
      {companyColoring && !colorByGc && (
        <div className="colorkey__switch" role="group" aria-label="建物の色の分け方">
          <button aria-pressed={!colorByRank} onClick={() => onRank(false)}>
            会社ごと
          </button>
          <button aria-pressed={colorByRank} onClick={() => onRank(true)}>
            売上ランク
          </button>
        </div>
      )}
      {open && (
        <div className="colorkey__body">
          {companyColoring && colorByRank && (
            <section>
              <div className="colorkey__head">建物の色＝不動産会社の売上（大手40社）</div>
              <ul className="colorkey__ranks">
                {DEVELOPER_RANKS.map((r) => (
                  <li key={r.key}>
                    <Swatch color={r.color} />
                    <b>{r.key}</b>
                    <span>
                      {r.label}
                      <small>{more ? r.companies.map((x) => x.name).join("・") : `${r.companies[0].name}${r.companies.length > 1 ? ` など${r.companies.length}社` : ""}`}</small>
                    </span>
                  </li>
                ))}
                <li>
                  <Swatch color={RANK_OTHER_COLOR} />
                  40社以外の会社
                </li>
              </ul>
              {infoKey}
              {constructionKey}
            </section>
          )}
          {companyColoring && !colorByRank && (
            <section>
              <div className="colorkey__head">建物の色＝{colorByGc ? "施工した会社" : "持ち主・運営の会社"}</div>
              <ul className="colorkey__grid">
                {majors.map((m) => (
                  <li key={m.key}>
                    <Swatch color={m.color} />
                    {m.name.replace("コーポレーション", "").replace(/（.*）$/, "")}
                  </li>
                ))}
                <li>
                  <Swatch color={OTHER_COMPANY_COLOR} />
                  その他
                </li>
              </ul>
              {infoKey}
              {constructionKey}
            </section>
          )}
          {companyColoring && (
            <button className="colorkey__more" aria-expanded={more} onClick={() => setMore((v) => !v)}>
              {more ? "くわしくを閉じる ▴" : "くわしく ▾"}
            </button>
          )}
          {companyColoring && more && (
            <section>
              <p className="colorkey__note">
                {colorByRank
                  ? "所有 → 開発 → 運営 の順に見て、最初に見つかった40社の会社の段（グループ会社を含む。共同開発は上の段）。売上は連結・単体・親会社の不動産部門が混ざる目安です。"
                  : colorByGc
                  ? "施工会社で色分け。共同企業体は先に載っている大手の色。"
                  : "所有 → 開発 → 運営 の順に見て、最初に分かった会社の色（グループ会社を含む）。"}
                位置や名前から推した情報（「推定」の印）を含みます。間違いは建物を開いて指摘できます。
              </p>
            </section>
          )}
          {(!companyColoring || more) && (
          <section>
            <div className="colorkey__head">{companyColoring ? "ほかの色" : "色の見方"}</div>
            <ul className="colorkey__list">
              {mode === "normal" ? (
                <>
                  <li>
                    <Swatch className="swatch--brand" />
                    確認済み（主な運営会社の色）
                  </li>
                  <li>
                    <Swatch color={NEUTRAL_VERIFIED_COLOR} />
                    確認済み・運営会社は不明
                  </li>
                  <li>
                    <Swatch color={NAMED_COLOR} />
                    建物名だけ判明（押して会社などの情報を送れます）
                  </li>
                  <li>
                    <Swatch color={UNVERIFIED_COLOR} />
                    会社の情報なし
                  </li>
                  <li>
                    <Swatch color={NON_TARGET_COLOR} />
                    対象外（住宅・小さな建物など）
                  </li>
                </>
              ) : (
                <>
                  <li>
                    <Swatch color={FILTER_HIGHLIGHT_COLOR} />
                    {mode === "gc" ? "施工会社として確認" : mode === "reit" ? "REITが所有" : "選んだ会社が関係"}（✓ピン）
                  </li>
                  <li>
                    <Swatch color={UNVERIFIED_COLOR} />
                    該当なし・未確認
                  </li>
                </>
              )}
              {hintsActive && mode !== "normal" && (
                <li>
                  <Swatch color={HINT_MATCH_COLOR} />
                  公開資料から集めた情報で該当
                </li>
              )}
              <li>
                <Swatch color={SELECTED_COLOR} />
                選んでいる建物
              </li>
            </ul>
          </section>
          )}
          {companyColoring && more && !colorByGc && !colorByRank && (
            <section>
              <div className="colorkey__head">名前が似ている会社</div>
              <dl className="colorkey__about">
                <dt>東急不動産と東急電鉄系</dt>
                <dd>
                  どちらも東急グループですが、別の会社です。東急電鉄系は東急株式会社（旧・東京急行電鉄）とそのグループで、駅・渋谷の再開発・百貨店などを含みます。同じグループなので、同じ緑の濃い・薄いで分けています。
                </dd>
                <dt>森ビルと森トラスト</dt>
                <dd>
                  もとは同じ森ビルのグループでしたが、創業者の息子の兄弟がそれぞれ率いる会社として、1990年代の終わりに分かれました。今は別の会社です。
                </dd>
              </dl>
            </section>
          )}
          {(!companyColoring || more) && (
            <p className="colorkey__links">
              <a href={href.about()}>データ・出典について</a>
              <a href={href.trivia()}>豆知識の一覧</a>
              <a href={href.reits()}>REITの一覧（何系か）</a>
            </p>
          )}
        </div>
      )}
    </aside>
  );
}
