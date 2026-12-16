import { useEffect, useState } from "react";
import { authErrorMessage, deleteAccount, openBilling, supabase, syncPlan, useAuth, validateCredentials } from "../auth/auth";
import { href } from "../router";
import { isPasswordPwned, PWNED_MESSAGE } from "../auth/pwned";
import { useQuota } from "../plan/quota";
import { PLAN_PRICE_TEXT } from "../plan/QuotaUI";
import { fetchAdmin } from "./Admin";
import { LegalLinks } from "./Legal";
import { REWARD_COUNT } from "../components/ReportIssue";

type Mode = "login" | "signup" | "reset";

const LOCKED_TEXT = "このアドレスは、ログインの失敗が1日の上限（10回）に達したので、しばらくログインできません。24時間たつか、「パスワードを忘れた場合」から再設定してください。";

/**
 * ログインの失敗の回数（/api/login-guard）。ok を渡さなければ今の状態を見るだけ、false で失敗を1回記録、true（ログイン後）で記録を消す。
 * 読めないときは null（止めない）
 */
async function loginGuard(email: string, ok?: boolean, token?: string): Promise<{ blocked: boolean; remaining: number } | null> {
  try {
    // メールアドレスはアドレス欄（URL）に載せず、本文で送る
    const r = await fetch("/api/login-guard", {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ email: email.trim(), ...(ok === undefined ? { check: true } : { ok }) }),
    });
    return r.ok ? ((await r.json()) as { blocked: boolean; remaining: number }) : null;
  } catch {
    return null;
  }
}

export function AccountPage() {
  const auth = useAuth();
  const quota = useQuota();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leaveReason, setLeaveReason] = useState("");
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  // 登録直後：確認メールのリンクが（スマホなど）別の端末で開かれても、この画面が自動でログインに切り替わるように、5秒ごとに最大10分、ログインを試す。
  // 確認前は「メール未確認」のエラーが返るだけ（ログイン失敗の回数には数えない）。パスワードはこの画面を開いている間だけ覚える
  const [waitConfirm, setWaitConfirm] = useState<{ email: string; password: string } | null>(null);
  useEffect(() => {
    const sb = supabase();
    if (!waitConfirm || !sb) return;
    let alive = true;
    let running = false;
    const until = Date.now() + 600_000;
    const finish = () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
    };
    const tick = async () => {
      if (!alive || running) return;
      if (Date.now() > until) {
        finish();
        return setWaitConfirm(null);
      }
      running = true;
      try {
        const { error } = await sb.auth.signInWithPassword(waitConfirm);
        if (!error) {
          // 画面が組み直されていても、地図へは必ず移る
          finish();
          setWaitConfirm(null);
          location.hash = href.map();
        } else if (alive && (error.status === 429 || /rate.?limit/i.test(error.message))) {
          // 回数制限にかかったら試すのをやめる。それ以外のエラー（メール未確認など）は、10分間そのまま試し続ける
          finish();
          setWaitConfirm(null);
        }
      } finally {
        running = false;
      }
    };
    // 画面に戻ってきた時（裏に回っていると、ブラウザが間隔を遅らせるため）もすぐ試す
    const onShow = () => {
      if (document.visibilityState === "visible") void tick();
    };
    const timer = setInterval(tick, 5000);
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      alive = false;
      finish();
    };
  }, [waitConfirm]);

  // 有料でない会員がマイページを開いたら、Stripe に契約を問い合わせ直す（支払い直後に通知より先に戻ってきた場合など）
  const { userId, paid, planLoaded, refreshPlan } = auth;
  // 登録直後の待ち中にログイン状態になったら（同じブラウザでリンクを開いた場合など）、地図へ移る
  useEffect(() => {
    if (waitConfirm && userId) {
      setWaitConfirm(null);
      location.hash = href.map();
    }
  }, [waitConfirm, userId]);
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
        if (await isPasswordPwned(password)) return setMsg({ tone: "err", text: PWNED_MESSAGE });
        const { data, error } = await sb.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: `${location.origin}${location.pathname}` } });
        if (error) throw error;
        if (!data.session) setWaitConfirm({ email: email.trim(), password });
        setMsg({ tone: "ok", text: data.session ? "登録しました。ログインしています。" : "確認メールを送りました。メールのリンクを開くと登録が完了します。確認が済むと、この画面は自動でログインに切り替わります（10分以内）。切り替わらないときは、「ログイン」から入ってください。" });
      } else if (mode === "login") {
        // 1日（24時間）に10回失敗したら、そのアドレスではログインさせない（2026-12-03 ユーザー指示）
        const g = await loginGuard(email);
        if (g?.blocked) return setMsg({ tone: "err", text: LOCKED_TEXT });
        const { data, error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
        if (error) {
          if (/invalid login credentials/i.test(error.message)) {
            const after = await loginGuard(email, false);
            if (after?.blocked) return setMsg({ tone: "err", text: LOCKED_TEXT });
            if (after) return setMsg({ tone: "err", text: `${authErrorMessage(error.message)}（今日あと${after.remaining}回まで試せます）` });
          }
          throw error;
        }
        void loginGuard(email, true, data.session?.access_token);
        setMsg({ tone: "ok", text: "ログインしました。" });
      } else {
        // 戻り先は「#/account」を付けない（付けると、Supabase がログインの印を「#/account#access_token=…」の形で付けてしまい、読めないことがある）。
        // 戻ってきたら auth.tsx が再設定のリンクだと気づいて、自動でマイページの新しいパスワードの入力へ移る（2026-12-03 ユーザー指示）
        const { error } = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${location.origin}${location.pathname}` });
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
            {auth.recovery && (
              <section className="account__newpass account__newpass--recovery" aria-label="新しいパスワード">
                <h2>新しいパスワードを決めてください</h2>
                <p className="muted small">再設定のメールのリンクから開きました。新しいパスワードを入れると、次からはそのパスワードでログインできます。</p>
                <NewPasswordForm onDone={() => auth.endRecovery?.()} />
              </section>
            )}
            <dl className="kv kv--wide">
              <dt>メールアドレス</dt>
              <dd>{auth.email}</dd>
              <dt>プラン</dt>
              <dd>{!planLoaded ? "確認中…" : auth.grantUntil && !auth.planStatus ? `有料プラン（無料で付与・${auth.grantUntil === "none" ? "期限なし" : `${auth.grantUntil}まで`}）` : auth.paid ? "有料プラン（契約中）" : auth.planStatus ? `無料（有料プランは${auth.planStatus === "canceled" ? "解約済み" : "停止中"}）` : "無料"}</dd>
              {planLoaded && adopted !== null && !auth.paid && (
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
            {planLoaded && !auth.paid && (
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
              {planLoaded && !auth.paid && (
                <button className="btn" onClick={async () => { const e = await openBilling("checkout"); setMsg(e ? { tone: "err", text: e } : null); }}>
                  {auth.planStatus ? `有料プランにする（${PLAN_PRICE_TEXT}・無制限）` : `有料プランを試す（初回1か月無料・その後${PLAN_PRICE_TEXT}）`}
                </button>
              )}
              {planLoaded && !auth.paid && (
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
            {!auth.recovery && (
              <details className="account__newpass">
                <summary>パスワードを変更する</summary>
                <NewPasswordForm />
              </details>
            )}
            <button className="btn" onClick={() => window.confirm("本当にログアウトしますか？") && void supabase()?.auth.signOut()}>
              ログアウト
            </button>
            <div className="account__withdraw">
              <button className="btn btn--danger" onClick={() => setLeaving(true)}>
                退会する
              </button>
            </div>
            {leaving && (
              <div role="dialog" aria-modal="true" aria-label="退会の確認" style={{ position: "fixed", inset: 0, zIndex: 3000, background: "rgba(0,0,0,.45)", display: "grid", placeItems: "center", padding: 16 }}>
                <div style={{ background: "#fff", color: "#222", borderRadius: 12, padding: "22px 20px", maxWidth: 380, width: "100%" }}>
                  <h2 style={{ margin: "0 0 10px", fontSize: 18 }}>本当に退会しますか？</h2>
                  <p style={{ margin: "0 0 12px", fontSize: 13, lineHeight: 1.6 }}>
                    会員登録と記録（見た建物の記録など）が削除され、元に戻せません。
                  </p>
                  {auth.planStatus && (
                    <p style={{ margin: "0 0 12px", fontSize: 13, lineHeight: 1.6, background: "#f1f6fe", borderRadius: 8, padding: "8px 10px" }}>
                      有料プランは、退会と同時に自動で解約されます。先に解約の手続きをする必要はなく、これ以降の請求もありません。（支払い済みの料金の日割りの返金はありません）
                    </p>
                  )}
                  <label style={{ display: "block", fontSize: 13, marginBottom: 14 }}>
                    差し支えなければ、理由を教えてください（任意）
                    <select value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} style={{ display: "block", width: "100%", marginTop: 4, padding: 6 }}>
                      <option value="">選ばない</option>
                      <option value="使わなくなった">使わなくなった</option>
                      <option value="料金が高い">料金が高い</option>
                      <option value="欲しい情報がなかった">欲しい情報がなかった</option>
                      <option value="使い方が分かりにくい">使い方が分かりにくい</option>
                      <option value="その他">その他</option>
                    </select>
                  </label>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button className="btn" style={{ flex: 1 }} disabled={leaveBusy} onClick={() => setLeaving(false)}>
                      やめる
                    </button>
                    <button
                      className="btn btn--danger"
                      style={{ flex: 1 }}
                      disabled={leaveBusy}
                      onClick={async () => {
                        setLeaveBusy(true);
                        const e = await deleteAccount(leaveReason);
                        setLeaveBusy(false);
                        setLeaving(false);
                        setMsg(e ? { tone: "err", text: e } : { tone: "ok", text: "退会しました。ご利用ありがとうございました。" });
                      }}
                    >
                      {leaveBusy ? "処理中…" : "退会する"}
                    </button>
                  </div>
                </div>
              </div>
            )}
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

/** 新しいパスワードを決める（再設定のリンクから来たとき・マイページから変えるとき。2026-12-03） */
function NewPasswordForm({ onDone }: { onDone?: () => void }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const sb = supabase();
    if (!sb) return;
    if (pw.length < 8) return setMsg({ tone: "err", text: "パスワードは8文字以上にしてください" });
    if (pw !== pw2) return setMsg({ tone: "err", text: "確認用のパスワードが一致しません" });
    setBusy(true);
    setMsg(null);
    if (await isPasswordPwned(pw)) {
      setBusy(false);
      return setMsg({ tone: "err", text: PWNED_MESSAGE });
    }
    const { error } = await sb.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return setMsg({ tone: "err", text: /different from the old/i.test(error.message) ? "今までと同じパスワードです。別のものにしてください" : authErrorMessage(error.message) });
    // 再設定できたら、ログインの失敗の記録も消す
    const sess = (await sb.auth.getSession()).data.session;
    if (sess?.user.email) void loginGuard(sess.user.email, true, sess.access_token);
    setPw("");
    setPw2("");
    setMsg({ tone: "ok", text: "新しいパスワードにしました。次からはこのパスワードでログインしてください。" });
    onDone?.();
  }
  return (
    <form className="account__form" onSubmit={save} noValidate>
      <label>
        新しいパスワード<span className="muted">（8文字以上）</span>
        <input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required />
      </label>
      <label>
        新しいパスワード（確認のためもう一度）
        <input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required />
      </label>
      <button className="btn btn--primary" type="submit" disabled={busy}>
        {busy ? "保存中…" : "新しいパスワードにする"}
      </button>
      {msg && (
        <p className={msg.tone === "ok" ? "account__ok" : "account__err"} role={msg.tone === "err" ? "alert" : "status"}>
          {msg.text}
        </p>
      )}
    </form>
  );
}
