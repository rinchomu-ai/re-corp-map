/**
 * 管理ページの会員1人ぶん（管理者だけ）
 *   GET  /api/admin-member?id=<会員ID>   詳細（メール確認・利用停止・契約・Stripe の契約履歴・無料付与・見た建物）
 *   POST /api/admin-member               操作。body = { id, action, until?, note?, cancel_subscription? }
 *     action: "ban"（利用停止＝ログインできなくする） / "unban"（停止を解く）
 *             "grant"（有料プランを無料で付ける。until = 期限の日付 YYYY-MM-DD、なしは期限なし） / "revoke"（無料付与を外す）
 *             "trust"（指摘を「確実＝確認なしですぐ反映」で送れるようにする） / "untrust"（外す）。trusted_reporters 表
 *             "delete"（会員登録を削除。続いている Stripe の契約があるときは cancel_subscription: true が要る。先に解約してから消す）
 * 自分自身の利用停止・削除はできない
 */
import { isAdminEmail, json, LIVE_STATUSES, requireAdmin, sbHeaders, stripe, type Ctx, type Env } from "./_lib";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function sb(env: Env, path: string, init: RequestInit = {}) {
  const r = await fetch(`${env.SUPABASE_URL}${path}`, {
    ...init,
    headers: { ...sbHeaders(env), "content-type": "application/json", ...(init.headers ?? {}) },
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Supabase ${r.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

async function subscriptionRow(env: Env, id: string) {
  const rows = (await sb(env, `/rest/v1/subscriptions?user_id=eq.${id}&select=status,stripe_customer_id,stripe_subscription_id,current_period_end`)) as any[];
  return rows[0] ?? null;
}

export async function onRequestGet({ request, env }: Ctx) {
  const admin = await requireAdmin(request, env);
  if (admin instanceof Response) return admin;
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!UUID.test(id)) return json({ error: "会員IDが正しくありません" }, 400);
  try {
    const [user, sub, grants, views, trusted] = await Promise.all([
      sb(env, `/auth/v1/admin/users/${id}`),
      subscriptionRow(env, id),
      (sb(env, `/rest/v1/plan_grants?user_id=eq.${id}&select=until,note,created_at`) as Promise<any[]>).catch(() => []),
      sb(env, `/rest/v1/building_views?user_id=eq.${id}&select=month,building_key,viewed_at&order=viewed_at.desc&limit=500`) as Promise<any[]>,
      // 指摘を「確実」で送れるか（trusted_reporters 表。まだ表がなければ null）
      (sb(env, `/rest/v1/trusted_reporters?user_id=eq.${id}&select=created_at,note`) as Promise<any[]>).then((r) => r[0] ?? false).catch(() => null),
    ]);
    // Stripe の契約履歴（顧客IDがあるときだけ）
    let history: any[] = [];
    if (sub?.stripe_customer_id && env.STRIPE_SECRET_KEY) {
      const list = await stripe(env, `subscriptions?customer=${encodeURIComponent(sub.stripe_customer_id)}&status=all&limit=20`).catch(() => null);
      history = ((list?.data ?? []) as any[]).map((s) => ({
        id: s.id,
        status: s.status,
        created: s.created ? new Date(s.created * 1000).toISOString() : null,
        canceled_at: s.canceled_at ? new Date(s.canceled_at * 1000).toISOString() : null,
        current_period_end: (s.current_period_end ?? s.items?.data?.[0]?.current_period_end) ? new Date((s.current_period_end ?? s.items.data[0].current_period_end) * 1000).toISOString() : null,
      }));
    }
    return json({
      id,
      email: user?.email ?? null,
      email_confirmed_at: user?.email_confirmed_at ?? null,
      created_at: user?.created_at ?? null,
      last_sign_in_at: user?.last_sign_in_at ?? null,
      banned_until: user?.banned_until ?? null,
      subscription: sub,
      history,
      grant: grants[0] ?? null,
      views,
      trusted_reporter: trusted,
      is_admin: isAdminEmail(env, user?.email),
      is_self: id === admin.id,
    });
  } catch (e) {
    return json({ error: String((e as Error).message) }, 502);
  }
}

export async function onRequestPost({ request, env }: Ctx) {
  const admin = await requireAdmin(request, env);
  if (admin instanceof Response) return admin;
  const body = (await request.json().catch(() => ({}))) as { id?: string; action?: string; until?: string | null; note?: string; cancel_subscription?: boolean };
  const id = body.id ?? "";
  if (!UUID.test(id)) return json({ error: "会員IDが正しくありません" }, 400);
  if ((body.action === "ban" || body.action === "delete") && id === admin.id) return json({ error: "自分自身は止めたり消したりできません" }, 400);
  try {
    switch (body.action) {
      case "ban":
        // 100年。ログイン中の人は、ログインの有効期限（最長1時間ほど）が切れた時点で使えなくなる
        await sb(env, `/auth/v1/admin/users/${id}`, { method: "PUT", body: JSON.stringify({ ban_duration: "876000h" }) });
        return json({ ok: true });
      case "unban":
        await sb(env, `/auth/v1/admin/users/${id}`, { method: "PUT", body: JSON.stringify({ ban_duration: "none" }) });
        return json({ ok: true });
      case "grant": {
        const until = body.until ? String(body.until) : null;
        if (until !== null && !/^\d{4}-\d{2}-\d{2}$/.test(until)) return json({ error: "期限の日付が正しくありません" }, 400);
        await sb(env, `/rest/v1/plan_grants?on_conflict=user_id`, {
          method: "POST",
          headers: { prefer: "resolution=merge-duplicates" },
          body: JSON.stringify({ user_id: id, until, note: (body.note ?? "").slice(0, 200) || null }),
        });
        return json({ ok: true });
      }
      case "revoke":
        await sb(env, `/rest/v1/plan_grants?user_id=eq.${id}`, { method: "DELETE" });
        return json({ ok: true });
      // 指摘を「確実（確認なしですぐ反映）」で送れるようにする／外す（2026-12-03）
      case "trust":
        await sb(env, `/rest/v1/trusted_reporters?on_conflict=user_id`, {
          method: "POST",
          headers: { prefer: "resolution=merge-duplicates" },
          body: JSON.stringify({ user_id: id, granted_by: admin.email, note: (body.note ?? "").slice(0, 200) || null }),
        });
        return json({ ok: true });
      case "untrust":
        await sb(env, `/rest/v1/trusted_reporters?user_id=eq.${id}`, { method: "DELETE" });
        return json({ ok: true });
      case "delete": {
        const sub = await subscriptionRow(env, id);
        const live = sub?.stripe_subscription_id && LIVE_STATUSES.has(sub.status);
        if (live) {
          if (!body.cancel_subscription) return json({ error: "続いている Stripe の契約があります。解約してから削除してください", needs_cancel: true }, 409);
          // 消したあとも課金が続かないよう、先に Stripe の契約をすぐ解約する
          await stripe(env, `subscriptions/${encodeURIComponent(sub.stripe_subscription_id)}`, undefined, "DELETE");
        }
        await sb(env, `/auth/v1/admin/users/${id}`, { method: "DELETE" });
        return json({ ok: true, canceled_subscription: !!live });
      }
      default:
        return json({ error: "操作の種類が正しくありません" }, 400);
    }
  } catch (e) {
    return json({ error: String((e as Error).message) }, 502);
  }
}
