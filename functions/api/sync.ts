/**
 * POST /api/sync：ログイン中の利用者の契約を Stripe に直接問い合わせて、契約状態の表に書き直す
 * Stripe からの通知（Webhook）が届かない・遅れたときの取り直し。マイページを開いたときに画面から呼ぶ
 * 探し方：申し込み時に契約へ付けた metadata.user_id で Stripe の検索 API を引く（反映まで1分ほどかかることがある）
 */
import { configured, currentUser, customerExistsOrClear, json, subscriptionOf, LIVE_STATUSES, saveSubscription, stripe, subscriptionRow, type Ctx } from "./_lib";

export async function onRequestPost({ request, env }: Ctx) {
  if (!configured(env)) return json({ error: "支払いの設定がまだです" }, 503);
  const user = await currentUser(request, env);
  if (!user) return json({ error: "ログインしてください" }, 401);
  try {
    const q = encodeURIComponent(`metadata['user_id']:'${user.id}'`);
    const found = await stripe(env, `subscriptions/search?query=${q}&limit=10`);
    const subs = ((found?.data ?? []) as any[]).sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
    // 続いている契約を優先し、なければいちばん新しい契約
    const sub = subs.find((s) => LIVE_STATUSES.has(s.status)) ?? subs[0];
    if (!sub) {
      // Stripe に契約がなく、記録の顧客IDも今の鍵で存在しない（テスト用の記録）なら、古い記録を消す
      const cur = await subscriptionOf(env, user.id);
      if (cur) await customerExistsOrClear(env, user.id, cur.stripe_customer_id);
      return json({ status: null });
    }
    const row = subscriptionRow(sub);
    if (row) await saveSubscription(env, row);
    return json({ status: sub.status });
  } catch (e) {
    return json({ error: String((e as Error).message) }, 502);
  }
}
