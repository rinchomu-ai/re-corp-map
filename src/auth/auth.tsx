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
}
const Ctx = createContext<AuthState>({ configured: false, loading: false, email: null });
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
  const value = useMemo(() => ({ configured: AUTH_CONFIGURED, loading, email: session?.user.email ?? null }), [loading, session]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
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
