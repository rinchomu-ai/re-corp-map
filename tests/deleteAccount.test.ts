import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequestPost } from "../functions/api/delete-account";

const env = {
  SUPABASE_URL: "https://sb.example",
  SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_ROLE_KEY: "service",
  STRIPE_SECRET_KEY: "sk_test_x",
};
const req = (body: unknown, token: string | null = "tok") =>
  new Request("https://site.example/api/delete-account", {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });

/** Supabase と Stripe への通信を偽物にし、呼ばれた順に記録する */
function mockFetch(sub: { status: string; stripe_subscription_id: string | null } | null) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const m = init?.method ?? "GET";
      calls.push(`${m} ${url}`);
      if (url.endsWith("/auth/v1/user")) return ok({ id: "u1", email: "a@example.com" });
      if (url.includes("/rest/v1/subscriptions")) return ok(sub ? [sub] : []);
      if (url.startsWith("https://api.stripe.com/")) return ok({ id: "sub_1", status: "canceled" });
      if (url.includes("/auth/v1/admin/users/")) return ok({});
      return new Response("not found", { status: 404 });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("退会", () => {
  it("ログインしていなければ断る", async () => {
    mockFetch(null);
    const r = await onRequestPost({ request: req({ confirm: "退会" }, null), env });
    expect(r.status).toBe(401);
  });
  it("確認の文字がなければ何も消さない", async () => {
    const calls = mockFetch(null);
    const r = await onRequestPost({ request: req({}), env });
    expect(r.status).toBe(400);
    expect(calls.some((c) => c.startsWith("DELETE"))).toBe(false);
  });
  it("契約がない会員は、会員登録だけを消す", async () => {
    const calls = mockFetch(null);
    const r = await onRequestPost({ request: req({ confirm: "退会" }), env });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, canceled_subscription: false });
    expect(calls).toContain("DELETE https://sb.example/auth/v1/admin/users/u1");
    expect(calls.some((c) => c.includes("api.stripe.com"))).toBe(false);
  });
  it("続いている契約がある会員は、先に Stripe の契約を解約してから消す", async () => {
    const calls = mockFetch({ status: "active", stripe_subscription_id: "sub_1" });
    const r = await onRequestPost({ request: req({ confirm: "退会" }), env });
    expect(await r.json()).toEqual({ ok: true, canceled_subscription: true });
    const stripeAt = calls.indexOf("DELETE https://api.stripe.com/v1/subscriptions/sub_1");
    const userAt = calls.indexOf("DELETE https://sb.example/auth/v1/admin/users/u1");
    expect(stripeAt).toBeGreaterThan(-1);
    expect(userAt).toBeGreaterThan(stripeAt);
  });
  it("解約済みの契約は解約し直さない", async () => {
    const calls = mockFetch({ status: "canceled", stripe_subscription_id: "sub_1" });
    await onRequestPost({ request: req({ confirm: "退会" }), env });
    expect(calls.some((c) => c.includes("api.stripe.com"))).toBe(false);
  });
});
