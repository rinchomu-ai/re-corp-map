/**
 * ログインの失敗の回数を数えて、1日（24時間）に10回失敗したらそのアドレスのログインを止める（2026-12-03 ユーザー指示）
 *   POST /api/login-guard { email, check:true } → { blocked, remaining }（メールは URL に載せない）
 *   POST /api/login-guard { email, ok }      ok=false なら失敗を1回記録、ok=true（本人のログイン中だけ）なら記録を消す
 * 失敗の記録は supabase/login_failures.sql の表（メールは SHA-256 だけ）。表がない・読めないときは止めない
 * 止めている間も、パスワード再設定のメールからは入れる
 */
import { currentUser, json, sbHeaders, type Ctx, type Env } from "./_lib";

export const LOGIN_FAIL_LIMIT = 10;
const DAY_MS = 24 * 3600_000;

async function emailHash(email: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.trim().toLowerCase()));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function failures(env: Env, hash: string): Promise<number | null> {
  const since = new Date(Date.now() - DAY_MS).toISOString();
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/login_failures?email_hash=eq.${hash}&created_at=gte.${encodeURIComponent(since)}&select=id`, {
    headers: { ...sbHeaders(env), prefer: "count=exact", range: "0-0" },
  });
  if (!r.ok) return null;
  const total = r.headers.get("content-range")?.split("/")[1];
  return total && total !== "*" ? Number(total) : ((await r.json()) as unknown[]).length;
}

/** 接続元（IP）の SHA-256 の先頭。IP そのものは残さない。IP が分からなければ null */
async function ipHash(request: Request): Promise<string | null> {
  const ip = request.headers.get("cf-connecting-ip") ?? "";
  if (!ip) return null;
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`login|${ip}`));
  return [...new Uint8Array(buf)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** この接続元が1日に記録させた失敗の数。ip_hash 列がまだない・読めないときは 0（従来どおり） */
async function ipFailures(env: Env, ip: string): Promise<number> {
  const since = new Date(Date.now() - DAY_MS).toISOString();
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/login_failures?ip_hash=eq.${ip}&created_at=gte.${encodeURIComponent(since)}&select=id`, {
    headers: { ...sbHeaders(env), prefer: "count=exact", range: "0-0" },
  }).catch(() => null);
  if (!r?.ok) return 0;
  const total = r.headers.get("content-range")?.split("/")[1];
  return total && total !== "*" ? Number(total) : 0;
}

const state = (n: number | null) => ({ blocked: n !== null && n >= LOGIN_FAIL_LIMIT, remaining: n === null ? LOGIN_FAIL_LIMIT : Math.max(0, LOGIN_FAIL_LIMIT - n), limit: LOGIN_FAIL_LIMIT });

export async function onRequestPost({ request, env }: Ctx) {
  const body = (await request.json().catch(() => ({}))) as { email?: string; ok?: boolean; check?: boolean };
  const email = String(body.email ?? "").slice(0, 320);
  if (!email || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json(state(null));
  const hash = await emailHash(email);
  if (body.check) return json(state(await failures(env, hash)));
  if (body.ok) {
    // ログインできたら、そのアドレスの失敗の記録を消す（本人がログインしているときだけ。ほかの人が消せないように）
    const user = await currentUser(request, env);
    if (!user?.email || user.email.toLowerCase() !== email.trim().toLowerCase()) return json({ error: "ログインしてください" }, 401);
    await fetch(`${env.SUPABASE_URL}/rest/v1/login_failures?email_hash=eq.${hash}`, { method: "DELETE", headers: sbHeaders(env) }).catch(() => null);
    return json(state(0));
  }
  await fetch(`${env.SUPABASE_URL}/rest/v1/login_failures`, {
    method: "POST",
    headers: { ...sbHeaders(env), "content-type": "application/json", prefer: "return=minimal" },
    body: JSON.stringify({ email_hash: hash }),
  }).catch(() => null);
  return json(state(await failures(env, hash)));
}
