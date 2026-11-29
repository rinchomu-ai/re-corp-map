/**
 * POST /api/stripe-webhook：Stripe からの通知（申し込み完了・更新・解約）を受け、契約状態を Supabase に書く
 * 署名（Stripe-Signature）を STRIPE_WEBHOOK_SECRET で確かめ、合わないものは捨てる。5分より古い通知も捨てる
 */
import { json, saveSubscription, type Ctx, type Env } from "./_lib";

async function verify(body: string, header: string | null, secret: string): Promise<boolean> {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const t = Number(parts.t);
  const sigs = header.split(",").filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!t || !sigs.length || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${body}`));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return sigs.some((s) => s.length === hex.length && [...s].every((c, i) => c === hex[i]));
}

async function onSubscription(env: Env, sub: any) {
  const userId = sub.metadata?.user_id;
  if (!userId) return;
  await saveSubscription(env, {
    user_id: userId,
    status: sub.status,
    stripe_customer_id: sub.customer,
    stripe_subscription_id: sub.id,
    current_period_end: sub.current_period_end ? new Date(sub.current_period_end * 1000).toISOString() : null,
  });
}

export async function onRequestPost({ request, env }: Ctx) {
  const body = await request.text();
  if (!env.STRIPE_WEBHOOK_SECRET || !(await verify(body, request.headers.get("stripe-signature"), env.STRIPE_WEBHOOK_SECRET))) return json({ error: "bad signature" }, 400);
  const ev = JSON.parse(body);
  const o = ev.data?.object ?? {};
  try {
    if (ev.type === "checkout.session.completed" && o.client_reference_id)
      await saveSubscription(env, { user_id: o.client_reference_id, status: "active", stripe_customer_id: o.customer, stripe_subscription_id: o.subscription });
    else if (ev.type?.startsWith("customer.subscription.")) await onSubscription(env, o);
  } catch (e) {
    return json({ error: String((e as Error).message) }, 500);
  }
  return json({ ok: true });
}
