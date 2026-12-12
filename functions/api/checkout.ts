/**
 * POST /api/checkout：有料プランの申し込み（Stripe の決済画面の URL を返す）
 * ログイン中の利用者だけ。金額・プランはサーバー側の STRIPE_PRICE_ID で決める（ブラウザからは受け取らない）
 */
import { configured, currentUser, customerExistsOrClear, json, LIVE_STATUSES, stripe, subscriptionOf, type Ctx } from "./_lib";

/** 初回の無料期間（日数） */
export const TRIAL_DAYS = 30;

export async function onRequestPost({ request, env }: Ctx) {
  if (!configured(env)) return json({ error: "支払いの設定がまだです" }, 503);
  const user = await currentUser(request, env);
  if (!user) return json({ error: "ログインしてください" }, 401);
  const app = env.APP_URL ?? new URL(request.url).origin;
  let current = await subscriptionOf(env, user.id);
  // テスト用の鍵で作った古い記録が残っていると、「すでに契約中」と誤判定したり、存在しない顧客IDで失敗したりする。実在しなければ記録を消して新規として扱う
  if (current && !(await customerExistsOrClear(env, user.id, current.stripe_customer_id))) current = null;
  // 契約が続いている人はもう一度申し込ませない（二重の課金を防ぐ）。支払いの管理はポータルから
  if (current?.status && LIVE_STATUSES.has(current.status)) return json({ error: "すでに契約中です。支払いの管理から確認してください" }, 409);
  const customer = current?.stripe_customer_id ?? null;
  // 初回かどうか：記録がない、または顧客IDのない記録（テスト用の古い記録を掃除したあとなど）は、本番ではまだ契約したことがないので初回扱い
  const firstTime = !current || !current.stripe_customer_id;
  try {
    const s = await stripe(env, "checkout/sessions", {
      mode: "subscription",
      "line_items[0][price]": env.STRIPE_PRICE_ID!,
      "line_items[0][quantity]": "1",
      client_reference_id: user.id,
      "metadata[user_id]": user.id,
      "subscription_data[metadata][user_id]": user.id,
      // 初めて申し込む人は最初の1か月を無料にする（お試し期間。カードは登録してもらい、終わると自動で課金）
      ...(firstTime ? { "subscription_data[trial_period_days]": String(TRIAL_DAYS) } : {}),
      ...(customer ? { customer } : user.email ? { customer_email: user.email } : {}),
      locale: "ja",
      // Stripe が販売者になって各国の税を扱う仕組み（Managed Payments）は使わない。国内向けの月額プランなので自分で販売する
      "managed_payments[enabled]": "false",
      success_url: `${app}/?paid=1#/account`,
      cancel_url: `${app}/#/account`,
    });
    return json({ url: s.url });
  } catch (e) {
    return json({ error: String((e as Error).message) }, 502);
  }
}
