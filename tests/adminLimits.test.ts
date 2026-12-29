import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequest } from "../functions/api/admin-limits";
import { fromForm } from "../src/pages/AdminLimits";
import { checkLimitSettings, readLimitSettings } from "../src/plan/limitSettings";

const good = { guest: 20, guest_ip: 20, member: 100, report_bonus: 20, filter: null };
const env = { SUPABASE_URL: "https://sb.test", SUPABASE_ANON_KEY: "a", SUPABASE_SERVICE_ROLE_KEY: "s", ADMIN_EMAILS: "admin@example.com" };

function server(email: string | null, opts: { denied?: boolean; stored?: unknown } = {}) {
  const writes: any[] = [];
  vi.stubGlobal("fetch", async (u: string, init?: RequestInit) => {
    if (u.includes("/auth/v1/user")) return email ? Response.json({ id: "u1", email }) : new Response("", { status: 401 });
    if (init?.method === "POST") {
      if (opts.denied) return new Response('{"code":"42501"}', { status: 403 });
      writes.push(JSON.parse(String(init.body)));
      return Response.json([writes.at(-1)]);
    }
    return Response.json([{ value: opts.stored ?? { guest: 20, member: 100, report_bonus: 20, guest_ip: 20 } }]);
  });
  const post = (value: unknown) => onRequest({ request: new Request("https://x.test/api/admin-limits", { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ value }) }), env });
  const get = () => onRequest({ request: new Request("https://x.test/api/admin-limits", { headers: { authorization: "Bearer t" } }), env });
  return { writes, post, get };
}
afterEach(() => vi.unstubAllGlobals());

describe("無料の制限の値の検査", () => {
  it("正しい値は通す。空欄にできるのは接続元の合計と絞り込みだけ", () => {
    expect(checkLimitSettings(good)).toEqual({ value: good });
    expect(checkLimitSettings({ ...good, guest_ip: null, filter: 10 })).toHaveProperty("value");
    expect(checkLimitSettings({ ...good, guest: null })).toHaveProperty("error");
  });
  it("負の数・小数・文字・大きすぎる数・絞り込みの0件は通さない", () => {
    for (const bad of [-1, 1.5, "20", NaN, 1e9]) expect(checkLimitSettings({ ...good, member: bad })).toHaveProperty("error");
    expect(checkLimitSettings({ ...good, filter: 0 })).toHaveProperty("error");
    expect(checkLimitSettings(null)).toHaveProperty("error");
  });
  it("入力欄：空欄は null、文字はエラーになる", () => {
    const f = { guest: "20", guest_ip: "", member: "100", report_bonus: "20", filter: " " };
    expect(checkLimitSettings(fromForm(f))).toEqual({ value: { ...good, guest_ip: null } });
    expect(checkLimitSettings(fromForm({ ...f, member: "百" }))).toHaveProperty("error");
  });
  it("保存がない項目は、実際に使う既定の値で出す", () => expect(readLimitSettings(undefined)).toEqual({ ...good, guest_ip: null }));
});

describe("/api/admin-limits", () => {
  it("ログインなしは401、管理者でない会員は403で、何も書かない", async () => {
    let s = server(null);
    expect((await s.post(good)).status).toBe(401);
    s = server("someone@example.com");
    expect((await s.post(good)).status).toBe(403);
    expect((await s.get()).status).toBe(403);
    expect(s.writes).toEqual([]);
  });
  it("管理者は読める・保存できる。知らない項目は残す", async () => {
    const s = server("admin@example.com", { stored: { guest: 20, member: 100, other: 1 } });
    expect((await (await s.get()).json()).value).toEqual({ ...good, guest_ip: null });
    expect(await (await s.post({ ...good, member: 50 })).json()).toEqual({ ok: true, value: { ...good, member: 50 } });
    expect(s.writes[0]).toMatchObject({ key: "free_limits", value: { ...good, member: 50, other: 1 } });
  });
  it("おかしい値は400で書かない。書き込みの許可がまだなら知らせる", async () => {
    const s = server("admin@example.com");
    expect((await s.post({ ...good, guest: -5 })).status).toBe(400);
    expect(s.writes).toEqual([]);
    expect(await (await server("admin@example.com", { denied: true }).post(good)).json()).toMatchObject({ needsSql: true });
  });
});
