/**
 * 支払い（Stripe）と会員（Supabase）のサーバー側の共通処理（Cloudflare Pages Functions）
 * 秘密鍵はすべて Cloudflare Pages の環境変数（暗号化された Secret）に置く。ブラウザには出さない
 *   STRIPE_SECRET_KEY        Stripe の秘密鍵（テスト中は sk_test_…）
 *   STRIPE_PRICE_ID          月額プランの価格ID（price_…）
 *   STRIPE_WEBHOOK_SECRET    Stripe の Webhook 署名の秘密（whsec_…）
 *   SUPABASE_URL             Supabase の URL（公開してよい値）
 *   SUPABASE_ANON_KEY        Supabase の anon キー（公開してよい値。ログイン中の利用者の確認に使う）
 *   SUPABASE_SERVICE_ROLE_KEY Supabase の service_role キー（契約状態の書き込みだけに使う）
 *   APP_URL                  公開URL（例: https://re-corp-map.pages.dev）
 */
export interface Env {
  STRIPE_SECRET_KEY?: string;
  STRIPE_PRICE_ID?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  APP_URL?: string;
}
export type Ctx = { request: Request; env: Env };

export const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8" } });

/** ログイン中の利用者（Authorization: Bearer <Supabase のアクセストークン>）を Supabase に確かめる */
export async function currentUser(req: Request, env: Env): Promise<{ id: string; email: string | null } | null> {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return null;
  const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY, authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const u = (await r.json()) as { id?: string; email?: string };
  return u.id ? { id: u.id, email: u.email ?? null } : null;
}

/** Stripe の API（SDK を使わず form 形式で呼ぶ） */
export async function stripe(env: Env, path: string, params: Record<string, string>): Promise<any> {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  const j = await r.json();
  if (!r.ok) throw new Error((j as any)?.error?.message ?? `Stripe ${r.status}`);
  return j;
}

/** 契約状態を Supabase の subscriptions 表に書く（service_role キー。サーバー側だけ） */
export async function saveSubscription(env: Env, row: Record<string, unknown>) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/subscriptions?on_conflict=user_id`, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY!,
      authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "content-type": "application/json",
      prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify({ ...row, updated_at: new Date().toISOString() }),
  });
  if (!r.ok) throw new Error(`Supabase ${r.status} ${await r.text()}`);
}

/** 利用者の Stripe の顧客ID（subscriptions 表から） */
export async function customerOf(env: Env, userId: string): Promise<string | null> {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/subscriptions?user_id=eq.${encodeURIComponent(userId)}&select=stripe_customer_id`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY!, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
  });
  if (!r.ok) return null;
  return ((await r.json()) as { stripe_customer_id?: string }[])[0]?.stripe_customer_id ?? null;
}

export const configured = (env: Env) => !!(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_ID && env.SUPABASE_URL && env.SUPABASE_ANON_KEY && env.SUPABASE_SERVICE_ROLE_KEY);
