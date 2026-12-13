/**
 * POST /api/delete-account：ログイン中の会員が自分で退会する
 * body = { confirm: "退会" }（押し間違いを防ぐため、画面で「退会」と入力してもらった文字を送る）
 * 続いている有料プランの契約があれば、先に Stripe の契約をすぐ解約してから（消したあとも課金が続かないように）、会員登録を削除する。
 * 会員登録を消すと、契約・閲覧・無料付与の記録も Supabase の外部キーで一緒に消える。日割りの返金はしない
 */
import { currentUser, json, LIVE_STATUSES, sbHeaders, stripe, type Ctx } from "./_lib";

export async function onRequestPost({ request, env }: Ctx) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "設定がまだです" }, 503);
  const user = await currentUser(request, env);
  if (!user) return json({ error: "ログインしてください" }, 401);
  const body = (await request.json().catch(() => ({}))) as { confirm?: string; reason?: string };
  if (body.confirm !== "退会") return json({ error: "確認の文字が正しくありません" }, 400);
  try {
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/subscriptions?user_id=eq.${encodeURIComponent(user.id)}&select=status,stripe_subscription_id`, { headers: sbHeaders(env) });
    if (!r.ok) throw new Error(`Supabase ${r.status} ${await r.text()}`);
    const sub = ((await r.json()) as { status: string; stripe_subscription_id: string | null }[])[0];
    const live = !!sub?.stripe_subscription_id && LIVE_STATUSES.has(sub.status);
    if (live) {
      if (!env.STRIPE_SECRET_KEY) return json({ error: "支払いの設定がまだのため、今は退会できません。問い合わせ先へご連絡ください" }, 503);
      await stripe(env, `subscriptions/${encodeURIComponent(sub.stripe_subscription_id!)}`, undefined, "DELETE");
    }
    // 退会の理由（任意）。誰のものか分からない形で残す（失敗しても退会は止めない）
    const reason = typeof body.reason === "string" ? body.reason.slice(0, 40) : "";
    if (reason) {
      await fetch(`${env.SUPABASE_URL}/rest/v1/leave_reasons`, { method: "POST", headers: { ...sbHeaders(env), "content-type": "application/json" }, body: JSON.stringify({ reason, was_paid: live }) }).catch(() => undefined);
    }
    const d = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(user.id)}`, { method: "DELETE", headers: sbHeaders(env) });
    if (!d.ok) throw new Error(`Supabase Auth ${d.status} ${await d.text()}`);
    return json({ ok: true, canceled_subscription: live });
  } catch (e) {
    return json({ error: String((e as Error).message) }, 502);
  }
}
