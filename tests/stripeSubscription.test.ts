import { describe, expect, it } from "vitest";
import { LIVE_STATUSES, subscriptionRow } from "../functions/api/_lib";

describe("Stripe の契約から表の行を作る", () => {
  it("新しい API（期間の終わりが明細側）でも期間の終わりを取る", () => {
    const row = subscriptionRow({ id: "sub_1", status: "active", customer: "cus_1", metadata: { user_id: "u1" }, items: { data: [{ current_period_end: 1767225600 }] } });
    expect(row).toMatchObject({ user_id: "u1", status: "active", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1", current_period_end: "2026-01-01T00:00:00.000Z" });
  });
  it("古い API（期間の終わりが契約側）も読む", () => {
    expect(subscriptionRow({ id: "sub_1", status: "canceled", customer: { id: "cus_1" }, metadata: { user_id: "u1" }, current_period_end: 1767225600 })?.current_period_end).toBe("2026-01-01T00:00:00.000Z");
  });
  it("利用者IDのない契約は書かない", () => {
    expect(subscriptionRow({ id: "sub_1", status: "active", metadata: {} })).toBeNull();
  });
  it("支払い待ちは契約が続いている扱い・解約済みは申し込み直せる", () => {
    expect(LIVE_STATUSES.has("past_due")).toBe(true);
    expect(LIVE_STATUSES.has("canceled")).toBe(false);
  });
});
