import { afterEach, describe, expect, it, vi } from "vitest";
import { customerExistsOrClear, isNoSuchCustomer } from "../functions/api/_lib";
import { onRequestPost as portal } from "../functions/api/portal";

const env: any = { STRIPE_SECRET_KEY: "rk_live_x", STRIPE_PRICE_ID: "price_x", SUPABASE_URL: "https://sb.test", SUPABASE_ANON_KEY: "a", SUPABASE_SERVICE_ROLE_KEY: "s" };
const noSuch = () => new Response(JSON.stringify({ error: { message: "No such customer: 'cus_test1'" } }), { status: 404 });

afterEach(() => vi.unstubAllGlobals());

describe("テスト用の鍵で作った古い顧客IDの掃除", () => {
  it("No such customer を見分ける", () => {
    expect(isNoSuchCustomer(new Error("No such customer: 'cus_1'"))).toBe(true);
    expect(isNoSuchCustomer(new Error("Rate limit"))).toBe(false);
  });
  it("顧客がなければ契約の記録を解約済みに書き換えて false（delete 権限がないので PATCH）", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: any) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      return url.includes("api.stripe.com") ? noSuch() : new Response("", { status: 204 });
    });
    expect(await customerExistsOrClear(env, "u1", "cus_test1")).toBe(false);
    expect(calls.some((c) => c.startsWith("PATCH https://sb.test/rest/v1/subscriptions?user_id=eq.u1"))).toBe(true);
  });
  it("顧客があれば消さずに true・通信エラーなど分からないときも消さない", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: any) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      return new Response(JSON.stringify({ id: "cus_ok" }), { status: 200 });
    });
    expect(await customerExistsOrClear(env, "u1", "cus_ok")).toBe(true);
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { message: "temporary" } }), { status: 500 }));
    expect(await customerExistsOrClear(env, "u1", "cus_ok")).toBe(true);
    expect(calls.some((c) => c.startsWith("PATCH"))).toBe(false);
    expect(await customerExistsOrClear(env, "u1", null)).toBe(true);
  });
  it("支払いの管理：古い顧客IDなら記録を消して、やり直しを案内（404）", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: any) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("/auth/v1/user")) return new Response(JSON.stringify({ id: "u1", email: "a@b.c" }), { status: 200 });
      if (url.includes("/rest/v1/subscriptions") && (init?.method ?? "GET") === "GET") return new Response(JSON.stringify([{ stripe_customer_id: "cus_test1", status: "active" }]), { status: 200 });
      if (url.includes("api.stripe.com")) return noSuch();
      return new Response("", { status: 204 });
    });
    const res = await portal({ request: new Request("https://x.test/api/portal", { method: "POST", headers: { authorization: "Bearer t" } }), env } as any);
    expect(res.status).toBe(404);
    expect(String((await res.json() as any).error)).toContain("やり直して");
    expect(calls.some((c) => c.startsWith("PATCH"))).toBe(true);
  });
});

import { onRequestPost as checkout } from "../functions/api/checkout";

describe("申し込み：初回の無料期間", () => {
  const run = async (row: any) => {
    let body = "";
    vi.stubGlobal("fetch", async (url: string, init?: any) => {
      if (url.includes("/auth/v1/user")) return new Response(JSON.stringify({ id: "u1", email: "a@b.c" }), { status: 200 });
      if (url.includes("/rest/v1/subscriptions") && (init?.method ?? "GET") === "GET") return new Response(JSON.stringify(row ? [row] : []), { status: 200 });
      if (url.includes("api.stripe.com/v1/customers/")) return new Response(JSON.stringify({ id: "cus_ok" }), { status: 200 });
      if (url.includes("api.stripe.com/v1/checkout/sessions")) { body = String(init?.body ?? ""); return new Response(JSON.stringify({ url: "https://checkout.test" }), { status: 200 }); }
      return new Response("", { status: 204 });
    });
    const res = await checkout({ request: new Request("https://x.test/api/checkout", { method: "POST", headers: { authorization: "Bearer t" } }), env } as any);
    return { res, body };
  };
  it("記録がない人は初回扱い（30日無料）", async () => {
    const { res, body } = await run(null);
    expect(res.status).toBe(200);
    expect(body).toContain("trial_period_days");
  });
  it("テスト用の古い記録を掃除したあと（顧客IDなし・解約済み）も初回扱い", async () => {
    const { body } = await run({ stripe_customer_id: null, status: "canceled" });
    expect(body).toContain("trial_period_days");
  });
  it("本番で一度契約して解約した人（顧客IDあり）には無料期間を付けない", async () => {
    const { body } = await run({ stripe_customer_id: "cus_ok", status: "canceled" });
    expect(body).not.toContain("trial_period_days");
  });
});
