/**
 * GET /api/detail?cid=way/123：建物1棟の詳細（出典URL・注意書きつきの会社の情報）を、無料の件数を確かめてから返す
 * （2026-12-17 閲覧制限をサーバー側で守る 第1段階。docs/閲覧制限をサーバー側で守る設計.md）
 *
 * - 詳細は public/data/hd/<番号>.json（src/domain/hintBucket.ts）。直接は開けないので、ここが ASSETS から読む
 * - 有料（active・trialing）・管理者が付けた有料・管理者は数えずに返す
 * - 無料会員は "u:<会員ID>"、未会員は接続元（IPアドレスを元に戻せない番号にしたもの）"ip:<番号>" ごとに、
 *   その月に詳細を開いた建物を detail_views 表に記録して数える。同じ建物は何度開いても1件
 *   上限：会員 = free_limits.member ＋ 採用された指摘 × report_bonus、未会員の接続元 = free_limits.guest_ip（なければ guest × 3）
 * - 上限を超えたら { locked: true }（建物の詳細は返さない。会社名は地図の索引にあるので、隠すのは出典・注意書きなど）
 * - Supabase の設定がない（手元での確認）・detail_views 表がまだない・数えられないときは返す（隠しすぎないように）
 * 返り値 { b: 建物の詳細 | null, locked?: true, used?, limit? }
 */
import { hintBucket, validDetailCid } from "../../src/domain/hintBucket";
import { currentUser, grantActive, isAdminEmail, json, sbHeaders, type Ctx, type Env } from "./_lib";
import { ipLimit } from "./guest-view";

const monthKeyJst = (now = Date.now()) => new Date(now + 9 * 3600_000).toISOString().slice(0, 7);

async function ipHash(ip: string, env: Env): Promise<string> {
  const data = new TextEncoder().encode(`${ip}|re-corp-map|${env.SUPABASE_URL ?? ""}`);
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return [...d].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

type Who = { kind: "free"; who: string; userId: string | null } | { kind: "unlimited" };

/** 有料・管理者なら unlimited。それ以外は数える相手 */
async function whoIs(request: Request, env: Env): Promise<Who | null> {
  const user = await currentUser(request, env);
  if (user) {
    if (isAdminEmail(env, user.email)) return { kind: "unlimited" };
    const base = `${env.SUPABASE_URL}/rest/v1`;
    const [subs, grants] = await Promise.all([
      fetch(`${base}/subscriptions?user_id=eq.${encodeURIComponent(user.id)}&select=status,stripe_customer_id`, { headers: sbHeaders(env) }).then((r) => (r.ok ? r.json() : [])) as Promise<{ status: string | null; stripe_customer_id: string | null }[]>,
      fetch(`${base}/plan_grants?user_id=eq.${encodeURIComponent(user.id)}&select=until`, { headers: sbHeaders(env) }).then((r) => (r.ok ? r.json() : [])) as Promise<{ until: string | null }[]>,
    ]);
    const s = subs[0];
    if (s?.stripe_customer_id && (s.status === "active" || s.status === "trialing")) return { kind: "unlimited" };
    if (grants[0] && grantActive(grants[0].until)) return { kind: "unlimited" };
    return { kind: "free", who: `u:${user.id}`, userId: user.id };
  }
  const ip = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  if (!ip) return null;
  return { kind: "free", who: `ip:${await ipHash(ip, env)}`, userId: null };
}

/** その月の上限 */
export function detailLimit(settings: { member?: unknown; report_bonus?: unknown; guest?: unknown; guest_ip?: unknown } | null | undefined, member: boolean, adopted: number): number {
  const n = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.floor(x) : d);
  if (!member) return ipLimit(settings);
  return n(settings?.member, 100) + n(settings?.report_bonus, 20) * Math.max(0, adopted);
}

/** 見てよいか：見たことのある建物はいつでも、ほかは上限まで */
export const allowDetail = (seen: boolean, used: number, limit: number) => seen || used < limit;

export async function onRequestGet({ request, env }: Ctx) {
  const cid = new URL(request.url).searchParams.get("cid")?.replace(/^osm:/, "") ?? "";
  if (!validDetailCid(cid)) return json({ error: "建物のIDが正しくありません" }, 400);
  if (!env.ASSETS) return json({ b: null });
  const file = await env.ASSETS.fetch(new URL(`/data/hd/${hintBucket(cid)}.json`, request.url).toString());
  const all = file.ok ? ((await file.json().catch(() => ({}))) as Record<string, { items?: unknown[] }>) : {};
  const b = all[cid] ?? null;
  const ok = (extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ b, ...extra }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store" } });
  // 会社の情報がない建物は数えない
  if (!b || !b.items?.length) return ok();
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return ok();
  try {
    const who = await whoIs(request, env);
    if (!who || who.kind === "unlimited") return ok();
    const month = monthKeyJst();
    const base = `${env.SUPABASE_URL}/rest/v1`;
    const w = encodeURIComponent(who.who);
    const [y, m] = month.split("-").map(Number);
    const from = new Date(Date.UTC(y, m - 1, 1) - 9 * 3600_000).toISOString();
    const [seenR, countR, settings, adopted] = await Promise.all([
      fetch(`${base}/detail_views?who=eq.${w}&month=eq.${month}&cid=eq.${encodeURIComponent(cid)}&select=cid`, { headers: sbHeaders(env) }),
      fetch(`${base}/detail_views?who=eq.${w}&month=eq.${month}&select=cid`, { method: "HEAD", headers: { ...sbHeaders(env), prefer: "count=exact" } }),
      fetch(`${base}/app_settings?key=eq.free_limits&select=value`, { headers: sbHeaders(env) }).then((r) => (r.ok ? r.json() : [])) as Promise<{ value: any }[]>,
      who.userId
        ? (fetch(`${base}/building_reports?user_id=eq.${encodeURIComponent(who.userId)}&status=in.(applied,partial)&reviewed_at=gte.${encodeURIComponent(from)}&select=id`, { headers: sbHeaders(env) }).then((r) => (r.ok ? r.json() : [])) as Promise<unknown[]>).then((a) => a.length)
        : Promise.resolve(0),
    ]);
    // 表がまだない（SQL を実行する前）・読めないときは数えない
    if (!seenR.ok || !countR.ok) return ok();
    const seen = ((await seenR.json()) as unknown[]).length > 0;
    const used = Number(countR.headers.get("content-range")?.split("/")[1] ?? "0") || 0;
    const limit = detailLimit(settings[0]?.value, !!who.userId, adopted);
    if (!allowDetail(seen, used, limit)) return json({ b: null, locked: true, used, limit });
    if (!seen)
      await fetch(`${base}/detail_views`, {
        method: "POST",
        headers: { ...sbHeaders(env), "content-type": "application/json", prefer: "resolution=ignore-duplicates" },
        body: JSON.stringify({ who: who.who, month, cid }),
      });
    return ok({ used: seen ? used : used + 1, limit });
  } catch {
    return ok();
  }
}
