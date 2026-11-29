/** 無料の件数の表示（画面上部の「今月あと◯件」と、上限に達したときの案内） */
import { useState } from "react";
import { openBilling, useAuth } from "../auth/auth";
import { href } from "../router";
import { useQuota } from "./quota";

/** 有料プランの月額（表示用。Stripe の価格を変えたらここも変える） */
export const PLAN_PRICE_TEXT = "月980円";

/** 無料で会社の絞り込みをしたとき、地図に出す建物の上限 */
export const FREE_FILTER_LIMIT = 10;

/** 会社の絞り込みを上限で切ったときの案内（ほかに何件あるか＋有料プランへ） */
export function FilterLimitNote({ shown, total, onClose, inline = false }: { shown: number; total: number; onClose?: () => void; inline?: boolean }) {
  const auth = useAuth();
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className={inline ? "quota-filter-inline" : "notice quota-filter"} role="status">
      <span>
        無料プランでは{shown}件まで表示しています。ほかに<b>{total - shown}件</b>あります。すべて見るには有料プラン（{PLAN_PRICE_TEXT}）へ。
        <span className="quota-filter__actions">
          {auth.userId ? (
            <button className="btn btn--primary" onClick={async () => setErr(await openBilling("checkout"))}>
              有料プランにする
            </button>
          ) : (
            <a className="btn btn--primary" href={href.account()}>
              会員登録・ログイン
            </a>
          )}
        </span>
        {err && (
          <span className="account__err" role="alert">
            {err}
          </span>
        )}
      </span>
      {!inline && onClose && (
        <button className="card__close notice__close" aria-label="閉じる" onClick={onClose}>
          ×
        </button>
      )}
    </div>
  );
}

/** 画面上部の小さな表示。有料・未設定では出さない。残り5件を切ったら色を変える */
export function QuotaBadge() {
  const q = useQuota();
  if (q.unlimited || !q.ready) return null;
  const low = q.remaining <= 5;
  return (
    <a
      className={`quota-badge ${low ? "quota-badge--low" : ""}`}
      href={href.account()}
      title={`今月、会社の情報を見られるのはあと${q.remaining}件です（毎月1日に戻ります）`}
      aria-label={`今月あと${q.remaining}件。プランの説明を見る`}
    >
      今月あと<b>{q.remaining}</b>件
    </a>
  );
}

/** 上限に達した建物で、会社の情報の代わりに出す案内 */
export function QuotaLock() {
  const q = useQuota();
  const auth = useAuth();
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="quota-lock" role="note">
      <div className="quota-lock__blur" aria-hidden="true">
        <span>運営会社 ●●●●●●●●</span>
        <span>施工会社 ●●●●●●</span>
        <span>設計 ●●●●●●●●●</span>
      </div>
      <p className="quota-lock__text">
        今月の無料分（{q.limit}件）を使い切りました。
        {q.member
          ? `建物の情報の誤りを指摘して採用されると、1件ごとに今月の上限が${q.reportBonus}件増えます。有料プラン（${PLAN_PRICE_TEXT}）なら無制限です。`
          : `無料の会員登録で月${q.memberLimit}件まで、有料プラン（${PLAN_PRICE_TEXT}）なら無制限に見られます。`}
        毎月1日に戻ります。
      </p>
      <div className="quota-lock__actions">
        {auth.userId ? (
          <button
            className="btn btn--primary"
            onClick={async () => {
              setErr(await openBilling("checkout"));
            }}
          >
            有料プランにする（{PLAN_PRICE_TEXT}）
          </button>
        ) : (
          <a className="btn btn--primary" href={href.account()}>
            会員登録・ログイン
          </a>
        )}
      </div>
      {err && (
        <p className="account__err" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}
