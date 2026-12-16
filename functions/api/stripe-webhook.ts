/**
 * POST /api/stripe-webhook：Stripe からの通知（申し込み完了・更新・解約）を受け、契約状態を Supabase に書く
 * 署名（Stripe-Signature）を STRIPE_WEBHOOK_SECRET で確かめ、合わないものは捨てる。5分より古い通知も捨てる
 * 通知は順番が前後したり重複したりするので、中身をそのまま書かず、毎回 Stripe から契約の今の状態を取り直して書く
 */
import { json, saveSubscription, stripe, subscriptionRow, type Ctx, type Env } from "./_lib";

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

/** 契約IDから今の状態を取り直して表に書く */
async function syncSubscription(env: Env, subscriptionId: string) {
  const sub = await stripe(env, `subscriptions/${encodeURIComponent(subscriptionId)}`);
  const row = subscriptionRow(sub);
  if (row) await saveSubscription(env, row);
}

export async function onRequestPost({ request, env }: Ctx) {
  const body = await request.text();
  if (!env.STRIPE_WEBHOOK_SECRET || !(await verify(body, request.headers.get("stripe-signature"), env.STRIPE_WEBHOOK_SECRET))) return json({ error: "bad signature" }, 400);
  if (!env.STRIPE_SECRET_KEY) return json({ error: "not configured" }, 503);
  const ev = JSON.parse(body);
  const o = ev.data?.object ?? {};
  try {
    let subId: string | null = null;
    if (ev.type === "checkout.session.completed" && o.mode === "subscription") subId = o.subscription;
    else if (ev.type?.startsWith("customer.subscription.")) subId = o.id;
    else if (ev.type?.startsWith("invoice.")) subId = o.subscription ?? o.parent?.subscription_details?.subscription ?? null;
    if (typeof subId === "string") await syncSubscription(env, subId);
  } catch (e) {
    // 会員が退会済み（外部キー違反）なら書く先がない。再送しても直らないので処理済み（200）にする
    if ((e as { userMissing?: boolean }).userMissing) {
      console.warn(`stripe-webhook: 会員が存在しないため契約の書き込みを見送り (${ev.type} ${ev.id})`);
      return json({ ok: true, skipped: "user_not_found" });
    }
    // 500 を返すと Stripe が時間をおいて送り直してくれる
    return json({ error: String((e as Error).message) }, 500);
  }
  return json({ ok: true });
}
