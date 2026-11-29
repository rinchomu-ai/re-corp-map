/**
 * POST /api/portal：支払いの管理（カードの変更・解約）。Stripe のカスタマーポータルの URL を返す
 */
import { configured, currentUser, customerOf, json, stripe, type Ctx } from "./_lib";

export async function onRequestPost({ request, env }: Ctx) {
  if (!configured(env)) return json({ error: "支払いの設定がまだです" }, 503);
  const user = await currentUser(request, env);
  if (!user) return json({ error: "ログインしてください" }, 401);
  const customer = await customerOf(env, user.id);
  if (!customer) return json({ error: "契約が見つかりません" }, 404);
  try {
    const s = await stripe(env, "billing_portal/sessions", { customer, return_url: `${env.APP_URL ?? new URL(request.url).origin}/#/account` });
    return json({ url: s.url });
  } catch (e) {
    return json({ error: String((e as Error).message) }, 502);
  }
}
