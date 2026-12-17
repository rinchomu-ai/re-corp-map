/**
 * 支払い（Stripe）と会員（Supabase）のサーバー側の共通処理（Cloudflare Pages Functions）
 * 秘密鍵はすべて Cloudflare Pages の環境変数（暗号化された Secret）に置く。ブラウザには出さない
 *   STRIPE_SECRET_KEY        Stripe の秘密鍵（テスト中は sk_test_…）
 *   STRIPE_PRICE_ID          月額プランの価格ID（price_…）
 *   STRIPE_WEBHOOK_SECRET    Stripe の Webhook 署名の秘密（whsec_…）
 *   SUPABASE_URL             Supabase の URL（公開してよい値）
 *   SUPABASE_ANON_KEY        Supabase の anon キー（公開してよい値。ログイン中の利用者の確認に使う）
 *   SUPABASE_SERVICE_ROLE_KEY Supabase の service_role キー（契約状態の書き込みだけに使う）
 *   APP_URL                  公開URL（例: https://fudousanmap.pages.dev）
 *   ADMIN_EMAILS             管理ページを開ける会員のメールアドレス（カンマ区切り）
 */
export interface Env {
  STRIPE_SECRET_KEY?: string;
  STRIPE_PRICE_ID?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  APP_URL?: string;
  ADMIN_EMAILS?: string;
  /** 静的ファイル（Cloudflare Pages が付ける。/api/detail が直接は開けない詳細ファイルを読む） */
  ASSETS?: { fetch: (input: string | Request) => Promise<Response> };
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

/** Stripe の API の版を固定する（アカウント側の既定の版が変わっても返り値の形が変わらないように） */
export const STRIPE_API_VERSION = "2025-03-31.basil";

/** Stripe の API（SDK を使わず form 形式で呼ぶ）。params なしは読み出し（GET）。method で DELETE も使える */
export async function stripe(env: Env, path: string, params?: Record<string, string>, method?: "DELETE"): Promise<any> {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: method ?? (params ? "POST" : "GET"),
    headers: {
      authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      "stripe-version": STRIPE_API_VERSION,
      ...(params ? { "content-type": "application/x-www-form-urlencoded" } : {}),
    },
    ...(params ? { body: new URLSearchParams(params).toString() } : {}),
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
  if (!r.ok) {
    const text = await r.text();
    throw Object.assign(new Error(`Supabase ${r.status} ${text}`), { userMissing: isUserMissing(r.status, text) });
  }
}

/** 外部キー違反（23503）＝会員がもういない、のときだけ true */
export function isUserMissing(status: number, text: string): boolean {
  if (status !== 409) return false;
  try { return (JSON.parse(text) as { code?: string }).code === "23503"; } catch { return text.includes("23503"); }
}

/** 利用者の契約の行（subscriptions 表から）。なければ null */
export async function subscriptionOf(env: Env, userId: string): Promise<{ stripe_customer_id: string | null; status: string | null } | null> {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/subscriptions?user_id=eq.${encodeURIComponent(userId)}&select=stripe_customer_id,status`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY!, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
  });
  if (!r.ok) return null;
  return ((await r.json()) as { stripe_customer_id: string | null; status: string | null }[])[0] ?? null;
}

/** 利用者の Stripe の顧客ID（subscriptions 表から） */
export async function customerOf(env: Env, userId: string): Promise<string | null> {
  return (await subscriptionOf(env, userId))?.stripe_customer_id ?? null;
}

/** Stripe の「この顧客はない」エラーか（テスト用の鍵で作った顧客IDを本番の鍵で呼んだときなど） */
export const isNoSuchCustomer = (e: unknown) => /No such customer/i.test(String((e as Error)?.message ?? e));

/**
 * 別の Stripe 環境（テスト用の鍵など）で作った古い契約の記録を片づける。
 * subscriptions 表には service_role の delete 権限がない（select・insert・update のみ）ので、行は消さず「解約済み」に書き換える
 */
export async function clearSubscription(env: Env, userId: string) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/subscriptions?user_id=eq.${encodeURIComponent(userId)}`, {
    method: "PATCH",
    headers: { ...sbHeaders(env), "content-type": "application/json" },
    body: JSON.stringify({ status: "canceled", stripe_customer_id: null, stripe_subscription_id: null, current_period_end: null, updated_at: new Date().toISOString() }),
  }).catch(() => null);
  if (!r?.ok) throw new Error(`契約の記録を直せませんでした（${r?.status ?? "通信エラー"}）`);
}

/**
 * いまの Stripe の鍵で、その顧客IDが実在するか確かめる。ないとき（テスト用の鍵で作った記録が残っている等）は
 * 古い記録を消して false を返す。通信の失敗などで分からないときは true（消さない）
 */
export async function customerExistsOrClear(env: Env, userId: string, customerId: string | null): Promise<boolean> {
  if (!customerId) return true;
  try {
    await stripe(env, `customers/${encodeURIComponent(customerId)}`);
    return true;
  } catch (e) {
    if (isNoSuchCustomer(e)) {
      await clearSubscription(env, userId).catch(() => null);
      return false;
    }
    return true;
  }
}

/** 契約が続いている状態（もう一度申し込ませない）。past_due（支払い待ち）も含む */
export const LIVE_STATUSES = new Set(["active", "trialing", "past_due", "unpaid", "incomplete"]);

/**
 * Stripe の契約オブジェクトから表に書く行を作る。
 * current_period_end は API 2025-03-31 以降は契約の明細（items）側にあるので両方を見る
 */
export function subscriptionRow(sub: any): Record<string, unknown> | null {
  const userId = sub?.metadata?.user_id;
  if (!userId) return null;
  const end = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end ?? null;
  return {
    user_id: userId,
    status: sub.status,
    stripe_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer?.id ?? null,
    stripe_subscription_id: sub.id,
    current_period_end: end ? new Date(end * 1000).toISOString() : null,
  };
}

export const configured = (env: Env) => !!(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_ID && env.SUPABASE_URL && env.SUPABASE_ANON_KEY && env.SUPABASE_SERVICE_ROLE_KEY);

/** サーバー側（service_role キー）で Supabase を呼ぶときのヘッダー */
export const sbHeaders = (env: Env) => ({ apikey: env.SUPABASE_SERVICE_ROLE_KEY!, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` });

/** 管理者（Cloudflare の ADMIN_EMAILS にメールがある会員）か確かめる。管理者でなければ返すべき応答を返す */
export async function requireAdmin(request: Request, env: Env): Promise<{ id: string; email: string } | Response> {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "設定がまだです" }, 503);
  const user = await currentUser(request, env);
  if (!user) return json({ error: "ログインしてください" }, 401);
  const admins = (env.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!user.email || !admins.includes(user.email.toLowerCase())) return json({ error: "管理者ではありません" }, 403);
  return { id: user.id, email: user.email };
}

/** 無料で付けた有料プランが今日有効か（until は日本時間の日付。null は期限なし） */
export function grantActive(until: string | null | undefined, now = Date.now()): boolean {
  if (until === undefined) return false;
  if (until === null) return true;
  return until >= new Date(now + 9 * 3600_000).toISOString().slice(0, 10);
}

/** 管理者か（ADMIN_EMAILS にメールがある） */
export function isAdminEmail(env: Env, email: string | null | undefined): boolean {
  const admins = (env.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return !!email && admins.includes(email.toLowerCase());
}

/**
 * 指摘を「確実（確認なしですぐ反映）」で送れる会員か（2026-12-03）：管理者か、管理者が付けた会員（trusted_reporters 表）。
 * 表がまだない・読めないときは管理者だけ
 */
export async function trustedReporter(request: Request, env: Env): Promise<{ id: string; email: string | null; admin: boolean } | null> {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const user = await currentUser(request, env);
  if (!user) return null;
  if (isAdminEmail(env, user.email)) return { ...user, admin: true };
  try {
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/trusted_reporters?user_id=eq.${encodeURIComponent(user.id)}&select=user_id`, { headers: sbHeaders(env) });
    if (!r.ok) return null;
    const rows = (await r.json()) as unknown[];
    return rows.length ? { ...user, admin: false } : null;
  } catch {
    return null;
  }
}
