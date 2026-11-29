import { useEffect, useState } from "react";
import { authErrorMessage, deleteAccount, openBilling, supabase, syncPlan, useAuth, validateCredentials } from "../auth/auth";
import { href } from "../router";
import { useQuota } from "../plan/quota";
import { PLAN_PRICE_TEXT } from "../plan/QuotaUI";
import { fetchAdmin } from "./Admin";
import { LegalLinks } from "./Legal";
import { REWARD_COUNT } from "../components/ReportIssue";

type Mode = "login" | "signup" | "reset";

export function AccountPage() {
  const auth = useAuth();
  const quota = useQuota();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const redirect = `${location.origin}${location.pathname}#/account`;

  // 有料でない会員がマイページを開いたら、Stripe に契約を問い合わせ直す（支払い直後に通知より先に戻ってきた場合など）
  const { userId, paid, planLoaded, refreshPlan } = auth;
  // 管理者なら管理ページへのリンクを出す（判定はサーバー側）
  const [isAdmin, setIsAdmin] = useState(false);
  // 今月送った指摘のうち採用された数（5件で翌月無料）
  const [adopted, setAdopted] = useState<number | null>(null);
  useEffect(() => {
    const sb = supabase();
    if (!sb || !userId) return setAdopted(null);
    let alive = true;
    const now = new Date(Date.now() + 9 * 3600_000);
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 9 * 3600_000).toISOString();
    void sb
      .from("building_reports")
      .select("status")
      .eq("user_id", userId)
      .gte("created_at", from)
      .then(({ data, error }) => {
        if (!alive) return;
        setAdopted(error ? null : ((data ?? []) as { status: string }[]).filter((x) => x.status === "applied" || x.status === "partial").length);
      });
    return () => {
      alive = false;
    };
  }, [userId]);
  useEffect(() => {
    if (!userId) return setIsAdmin(false);
    let alive = true;
    void fetchAdmin("?check=1").then((r) => alive && setIsAdmin(r.ok));
    return () => {
      alive = false;
    };
  }, [userId]);
  useEffect(() => {
    if (!userId || !planLoaded || paid) return;
    let alive = true;
    void syncPlan().then((err) => {
      if (!alive) return;
      if (err) setMsg({ tone: "err", text: `契約の確認：${err}` });
      else refreshPlan();
    });
    return () => {
      alive = false;
    };
  }, [userId, planLoaded, paid]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const sb = supabase();
    if (!sb) return;
    const bad = mode === "reset" ? validateCredentials(email, "x", "login") : validateCredentials(email, password, mode);
    if (bad) return setMsg({ tone: "err", text: bad });
    setBusy(true);
    setMsg(null);
    try {
      if (mode === "signup") {
        const { data, error } = await sb.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: redirect } });
        if (error) throw error;
        setMsg({ tone: "ok", text: data.session ? "登録しました。ログインしています。" : "確認メールを送りました。メールのリンクを開くと登録が完了します。" });
      } else if (mode === "login") {
        const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
        setMsg({ tone: "ok", text: "ログインしました。" });
      } else {
        const { error } = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: redirect });
        if (error) throw error;
        setMsg({ tone: "ok", text: "パスワード再設定のメールを送りました（登録済みのアドレスの場合）。" });
      }
      setPassword("");
    } catch (err) {
      setMsg({ tone: "err", text: authErrorMessage(err instanceof Error ? err.message : String(err)) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page" role="dialog" aria-modal="true" aria-label="会員">
      <header className="page__head">
        <a className="page__back" href={href.map()} aria-label="地図に戻る">
          ← 地図
        </a>
        <h1 className="page__title">{auth.email ? "マイページ" : mode === "signup" ? "会員登録" : mode === "reset" ? "パスワード再設定" : "ログイン"}</h1>
      </header>
      <div className="page__body account">
        {!auth.configured ? (
          <p className="muted">会員機能は準備中です（接続先が未設定のため、登録・ログインはまだできません）。</p>
        ) : auth.loading ? (
          <p className="muted">読み込み中…</p>
        ) : auth.email ? (
          <>
            <dl className="kv kv--wide">
              <dt>メールアドレス</dt>
              <dd>{auth.email}</dd>
              <dt>プラン</dt>
              <dd>{auth.grantUntil && !auth.planStatus ? `有料プラン（無料で付与・${auth.grantUntil === "none" ? "期限なし" : `${auth.grantUntil}まで`}）` : auth.paid ? "有料プラン（契約中）" : auth.planStatus ? `無料（有料プランは${auth.planStatus === "canceled" ? "解約済み" : "停止中"}）` : "無料"}</dd>
              {adopted !== null && !auth.paid && (
                <>
                  <dt>今月採用された指摘</dt>
                  <dd>
                    {adopted}件（1件ごとに今月の上限が+{quota.reportBonus || 20}件。{REWARD_COUNT}件で翌月の有料プランが無料）
                  </dd>
                </>
              )}
              {!quota.unlimited && quota.ready && (
                <>
                  <dt>今月の利用</dt>
                  <dd>
                    {quota.used} / {quota.limit}件（あと{quota.remaining}件・毎月1日に戻ります）
                    {quota.adopted > 0 && (
                      <span className="muted small">
                        {" "}
                        基本{quota.memberLimit}件＋採用された指摘{quota.adopted}件×{quota.reportBonus}件
                      </span>
                    )}
                  </dd>
                </>
              )}
            </dl>
            {!auth.paid && (
              <p className="muted small">
                無料の会員は、建物の会社の情報（運営・所有・設計・施工など）を月{quota.unlimited ? "" : quota.memberLimit}件まで見られます（同じ建物は何度開いても1件）。指摘が採用されると、1件ごとにその月の上限が{quota.reportBonus}件増えます。有料プラン（{PLAN_PRICE_TEXT}）なら無制限です。
              </p>
            )}
            <div className="account__billing">
              {auth.planStatus ? (
                <button className="btn" onClick={async () => { const e = await openBilling("portal"); setMsg(e ? { tone: "err", text: e } : null); }}>
                  支払いの管理（カードの変更・解約）
                </button>
              ) : null}
              {!auth.paid && (
                <button className="btn" onClick={async () => { const e = await openBilling("checkout"); setMsg(e ? { tone: "err", text: e } : null); }}>
                  {auth.planStatus ? `有料プランにする（${PLAN_PRICE_TEXT}・無制限）` : `有料プランを試す（初回1か月無料・その後${PLAN_PRICE_TEXT}）`}
                </button>
              )}
              {!auth.paid && (
                <p className="muted small">
                  お申し込みの前に、<a href={href.legal("terms")}>利用規約</a>と<a href={href.legal("tokushoho")}>特定商取引法に基づく表記</a>をご確認ください。お申し込みをもって同意したものとみなします。
                </p>
              )}
            </div>
            {msg && (
              <p className={msg.tone === "ok" ? "account__ok" : "account__err"} role={msg.tone === "err" ? "alert" : "status"}>
                {msg.text}
              </p>
            )}
            {isAdmin && (
              <a className="btn" href={href.admin()}>
                管理ページ
              </a>
            )}
            <button className="btn" onClick={() => supabase()?.auth.signOut()}>
              ログアウト
            </button>
            <div className="account__withdraw">
              <button
                className="btn btn--danger"
                onClick={async () => {
                  const paidNote = auth.planStatus ? "続いている有料プランの契約はすぐ解約され、日割りの返金はありません。" : "";
                  const typed = window.prompt(`退会すると、会員登録と記録（見た建物の記録など）が削除され、元に戻せません。${paidNote}続けるには「退会」と入力してください`);
                  if (typed !== "退会") return;
                  const e = await deleteAccount();
                  setMsg(e ? { tone: "err", text: e } : { tone: "ok", text: "退会しました。ご利用ありがとうございました。" });
                }}
              >
                退会する
              </button>
            </div>
          </>
        ) : (
          <>
            {mode !== "reset" && (
              <div className="account__tabs" role="tablist">
                <button role="tab" aria-selected={mode === "login"} className={mode === "login" ? "is-on" : ""} onClick={() => (setMode("login"), setMsg(null))}>
                  ログイン
                </button>
                <button role="tab" aria-selected={mode === "signup"} className={mode === "signup" ? "is-on" : ""} onClick={() => (setMode("signup"), setMsg(null))}>
                  会員登録
                </button>
              </div>
            )}
            <form className="account__form" onSubmit={submit} noValidate>
              <label>
                メールアドレス
                <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </label>
              {mode !== "reset" && (
                <label>
                  パスワード{mode === "signup" && <span className="muted">（8文字以上）</span>}
                  <input
                    type="password"
                    autoComplete={mode === "signup" ? "new-password" : "current-password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </label>
              )}
              <button className="btn btn--primary" type="submit" disabled={busy}>
                {busy ? "送信中…" : mode === "signup" ? "登録する" : mode === "reset" ? "再設定メールを送る" : "ログイン"}
              </button>
            </form>
            {msg && (
              <p className={msg.tone === "ok" ? "account__ok" : "account__err"} role={msg.tone === "err" ? "alert" : "status"}>
                {msg.text}
              </p>
            )}
            <p className="small">
              {mode === "reset" ? (
                <button className="linkbtn" onClick={() => (setMode("login"), setMsg(null))}>
                  ログインに戻る
                </button>
              ) : (
                <button className="linkbtn" onClick={() => (setMode("reset"), setMsg(null))}>
                  パスワードを忘れた場合
                </button>
              )}
            </p>
            <p className="muted small">
              登録で保存するのはメールアドレスとパスワード（暗号化して保存）だけです。登録すると、<a href={href.legal("terms")}>利用規約</a>と<a href={href.legal("privacy")}>プライバシーポリシー</a>に同意したものとみなします。
            </p>
            {!quota.unlimited && (
              <p className="muted small">
                建物の会社の情報は、ログインなしで月{quota.member ? "" : quota.limit}件、無料の会員登録で月{quota.memberLimit}件まで見られます（指摘が採用されるとさらに増えます）。有料プラン（{PLAN_PRICE_TEXT}）なら無制限です。
              </p>
            )}
          </>
        )}
        <LegalLinks />
      </div>
    </div>
  );
}
