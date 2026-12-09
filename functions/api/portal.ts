/**
 * POST /api/portal：支払いの管理（カードの変更・解約）。Stripe のカスタマーポータルの URL を返す
 */
import { clearSubscription, configured, currentUser, customerOf, isNoSuchCustomer, json, stripe, type Ctx } from "./_lib";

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
    // 別の環境（テスト用の鍵など）で作った古い顧客IDが残っているとき：記録を消して、申し込みからやり直せるようにする
    if (isNoSuchCustomer(e)) {
      await clearSubscription(env, user.id).catch(() => null);
      return json({ error: "契約が見つかりません。以前のテスト用の記録を消しました。有料プランの申し込みからやり直してください" }, 404);
    }
    return json({ error: String((e as Error).message) }, 502);
  }
}
