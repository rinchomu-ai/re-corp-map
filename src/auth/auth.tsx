/**
 * 会員登録・ログイン（Supabase Auth）
 *
 * - 接続先は VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY（公開用の anon キー。ブラウザに出てよい値）。
 *   service_role キー等の秘密鍵はブラウザに置かない（サーバー側の環境変数でのみ扱う）
 * - 未設定なら会員機能は「準備中」と表示し、外部への送信は一切しない
 * - 保存するのはメールアドレスとパスワード（Supabase 側でハッシュ化）のみ
 */
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";

const URL = import.meta.env?.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined;

export const AUTH_CONFIGURED = !!(URL && KEY);
let client: SupabaseClient | null = null;
export function supabase(): SupabaseClient | null {
  if (!AUTH_CONFIGURED) return null;
  client ??= createClient(URL!, KEY!, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  return client;
}

export interface AuthState {
  configured: boolean;
  loading: boolean;
  email: string | null;
  /** 有料プランの契約中か（Supabase の subscriptions 表。Stripe の通知でサーバー側が書く） */
  paid: boolean;
  /** 契約の状態（Stripe のまま。active・canceled など）。契約がなければ null */
  planStatus: string | null;
  /** 契約の状態を読み終えたか（ログインしていなければ true） */
  planLoaded: boolean;
  /** ログイン中の利用者のID。ログインしていなければ null */
  userId: string | null;
  /** 契約の状態を読み直す */
  refreshPlan: () => void;
}
const Ctx = createContext<AuthState>({ configured: false, loading: false, email: null, paid: false, planStatus: null, planLoaded: true, userId: null, refreshPlan: () => {} });
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(AUTH_CONFIGURED);
  useEffect(() => {
    const sb = supabase();
    if (!sb) return;
    sb.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data } = sb.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  const [planStatus, setPlanStatus] = useState<string | null>(null);
  const [planFor, setPlanFor] = useState<string | null>(null);
  const [planNonce, setPlanNonce] = useState(0);
  const userId = session?.user.id ?? null;
  useEffect(() => {
    const sb = supabase();
    if (!sb || !userId) return setPlanStatus(null);
    let alive = true;
    sb.from("subscriptions")
      .select("status")
      .eq("user_id", userId)
      .maybeSingle()
      .then(({ data }) => {
        if (!alive) return;
        setPlanStatus((data as { status?: string } | null)?.status ?? null);
        setPlanFor(userId);
      });
    return () => {
      alive = false;
    };
  }, [userId, planNonce]);
  const value = useMemo(
    () => ({
      configured: AUTH_CONFIGURED,
      loading,
      email: session?.user.email ?? null,
      paid: isPaidStatus(planStatus),
      planStatus,
      planLoaded: !userId || planFor === userId,
      userId,
      refreshPlan: () => setPlanNonce((n) => n + 1),
    }),
    [loading, session, planStatus, planFor, userId],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** 有料として扱う契約の状態（Stripe の active・trialing） */
export function isPaidStatus(status: string | null | undefined): boolean {
  return status === "active" || status === "trialing";
}

/** 支払いの画面（申し込み・管理）の URL をサーバーからもらって移る。失敗したらエラーの文を返す */
export async function openBilling(kind: "checkout" | "portal"): Promise<string | null> {
  const sb = supabase();
  const token = (await sb?.auth.getSession())?.data.session?.access_token;
  if (!token) return "ログインしてください";
  try {
    const r = await fetch(`/api/${kind}`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
    const j = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
    if (!r.ok || !j.url) return j.error ?? "支払いの画面を開けませんでした";
    location.href = j.url;
    return null;
  } catch {
    return "支払いの画面を開けませんでした（回線を確かめてください）";
  }
}

/**
 * 契約をサーバーから Stripe に問い合わせ直して表に書き直してもらう（通知が届かない・遅れたときの取り直し）。
 * 失敗したらエラーの文を返す
 */
export async function syncPlan(): Promise<string | null> {
  const token = (await supabase()?.auth.getSession())?.data.session?.access_token;
  if (!token) return "ログインしてください";
  try {
    const r = await fetch("/api/sync", { method: "POST", headers: { authorization: `Bearer ${token}` } });
    if (r.ok) return null;
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    return j.error ?? "契約の確認に失敗しました";
  } catch {
    return "契約の確認に失敗しました（回線を確かめてください）";
  }
}

/** 入力チェック（送信前）。問題なければ null */
export function validateCredentials(email: string, password: string, mode: "signup" | "login"): string | null {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "メールアドレスの形式が正しくありません";
  if (mode === "signup" && password.length < 8) return "パスワードは8文字以上にしてください";
  if (!password) return "パスワードを入力してください";
  return null;
}

/** Supabase のエラーを日本語に */
export function authErrorMessage(msg: string): string {
  if (/invalid login credentials/i.test(msg)) return "メールアドレスまたはパスワードが違います";
  if (/already registered|already been registered/i.test(msg)) return "このメールアドレスはすでに登録されています";
  if (/email not confirmed/i.test(msg)) return "メールアドレスの確認が済んでいません。届いたメールのリンクを開いてください";
  if (/rate limit|too many/i.test(msg)) return "短時間に試行が多すぎます。しばらく待ってからお試しください";
  if (/password/i.test(msg)) return "パスワードが条件を満たしていません";
  return "処理に失敗しました。時間をおいてお試しください";
}
