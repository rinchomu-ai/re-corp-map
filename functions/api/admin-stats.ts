/**
 * GET /api/admin-stats：管理ページの集計（管理者だけ）
 *   ?check=1         管理者かどうかだけ返す（マイページにリンクを出すため）
 *   ?month=YYYY-MM   集計する月（既定は日本時間の今月）
 * 管理者 = Cloudflare の変数 ADMIN_EMAILS（カンマ区切り）にメールアドレスがある会員
 * 数えるもの：建物の会社の情報を開いた件数（同じ建物は月に1件）。未会員は端末ごと、会員はアカウントごと。
 * 有料・無料の区別は今の契約状態で行う（過去の月も今の状態で分ける）
 */
import { grantActive, json, requireAdmin, sbHeaders, type Ctx, type Env } from "./_lib";

type View = { kind: "member" | "guest"; who: string; day: string; n: number };
type Kind = "guest" | "free" | "paid";

const monthKeyJst = (now = Date.now()) => new Date(now + 9 * 3600_000).toISOString().slice(0, 7);

/** Supabase の表を全部読む（1回1000行ずつ） */
async function fetchAll<T>(env: Env, path: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, { headers: { ...sbHeaders(env), "range-unit": "items", range: `${from}-${from + 999}` } });
    if (!r.ok) throw new Error(`Supabase ${r.status} ${await r.text()}`);
    const rows = (await r.json()) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

/** 登録している会員の一覧（Supabase Auth の管理用 API） */
async function listUsers(env: Env) {
  const out: { id: string; email: string | null; created_at: string; last_sign_in_at: string | null; email_confirmed_at: string | null; banned_until: string | null }[] = [];
  for (let page = 1; ; page++) {
    const r = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/users?page=${page}&per_page=1000`, { headers: sbHeaders(env) });
    if (!r.ok) throw new Error(`Supabase Auth ${r.status} ${await r.text()}`);
    const users = ((await r.json()) as { users?: any[] }).users ?? [];
    for (const u of users)
      out.push({ id: u.id, email: u.email ?? null, created_at: u.created_at, last_sign_in_at: u.last_sign_in_at ?? null, email_confirmed_at: u.email_confirmed_at ?? null, banned_until: u.banned_until ?? null });
    if (users.length < 1000) return out;
  }
}

const emptyStat = () => ({ people: 0, views: 0 });

/** 日・月ごとに、種別（未会員・無料・有料）ごとの人数と件数をまとめる */
export function summarize(views: View[], kindOf: (v: View) => Kind, keyOf: (day: string) => string) {
  const m = new Map<string, Record<Kind, { people: Set<string>; views: number }>>();
  for (const v of views) {
    const k = keyOf(v.day);
    let e = m.get(k);
    if (!e) m.set(k, (e = { guest: { people: new Set(), views: 0 }, free: { people: new Set(), views: 0 }, paid: { people: new Set(), views: 0 } }));
    const kind = kindOf(v);
    e[kind].people.add(v.who);
    e[kind].views += v.n;
  }
  return (key: string) => {
    const e = m.get(key);
    const pick = (kind: Kind) => (e ? { people: e[kind].people.size, views: e[kind].views } : emptyStat());
    return { guest: pick("guest"), free: pick("free"), paid: pick("paid") };
  };
}

export async function onRequestGet({ request, env }: Ctx) {
  const admin = await requireAdmin(request, env);
  if (admin instanceof Response) return admin;
  const url = new URL(request.url);
  if (url.searchParams.has("check")) return json({ admin: true });
  const qm = url.searchParams.get("month") ?? "";
  const month = /^\d{4}-\d{2}$/.test(qm) ? qm : monthKeyJst();

  try {
    const [views, subs, users, grants] = await Promise.all([
      fetchAll<View>(env, "admin_daily_views?select=kind,who,day,n"),
      fetchAll<{ user_id: string; status: string }>(env, "subscriptions?select=user_id,status"),
      listUsers(env),
      // 無料で付けた有料プラン（表がまだなければ空として続ける）
      fetchAll<{ user_id: string; until: string | null }>(env, "plan_grants?select=user_id,until").catch(() => []),
    ]);
    // 未会員の無料の上限（app_settings。読めなければ既定の10件）
    const limits = (await fetchAll<{ value: { guest?: number } }>(env, "app_settings?key=eq.free_limits&select=value").catch(() => []))[0]?.value;
    const statusOf = new Map(subs.map((s) => [s.user_id, s.status]));
    const grantOf = new Map(grants.map((g) => [g.user_id, g.until]));
    const isPaid = (id: string) => ["active", "trialing"].includes(statusOf.get(id) ?? "") || grantActive(grantOf.get(id));
    const kindOf = (v: View): Kind => (v.kind === "guest" ? "guest" : isPaid(v.who) ? "paid" : "free");

    // 日ごと（選んだ月の1日〜末日）
    const [y, mo] = month.split("-").map(Number);
    const daysIn = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const byDay = summarize(views, kindOf, (d) => d);
    const daily = Array.from({ length: daysIn }, (_, i) => {
      const day = `${month}-${String(i + 1).padStart(2, "0")}`;
      return { day, ...byDay(day) };
    });

    // 月ごと（選んだ月までの12か月）
    const byMonth = summarize(views, kindOf, (d) => d.slice(0, 7));
    const monthly = Array.from({ length: 12 }, (_, i) => {
      const d = new Date(Date.UTC(y, mo - 1 - (11 - i), 1));
      const key = d.toISOString().slice(0, 7);
      return { month: key, ...byMonth(key) };
    });

    // アカウントごと（その月の件数・累計）
    const monthViews = new Map<string, number>();
    const totalViews = new Map<string, number>();
    for (const v of views) {
      if (v.kind !== "member") continue;
      totalViews.set(v.who, (totalViews.get(v.who) ?? 0) + v.n);
      if (v.day.startsWith(month)) monthViews.set(v.who, (monthViews.get(v.who) ?? 0) + v.n);
    }
    const accounts = users
      .map((u) => ({
        id: u.id,
        email: u.email,
        email_confirmed: !!u.email_confirmed_at,
        banned: !!u.banned_until && Date.parse(u.banned_until) > Date.now(),
        grant: grantOf.has(u.id) ? { until: grantOf.get(u.id) ?? null, active: grantActive(grantOf.get(u.id)) } : null,
        plan: isPaid(u.id) ? "paid" : "free",
        status: statusOf.get(u.id) ?? null,
        month_views: monthViews.get(u.id) ?? 0,
        total_views: totalViews.get(u.id) ?? 0,
        created_at: u.created_at,
        last_sign_in_at: u.last_sign_in_at,
      }))
      .sort((a, b) => b.month_views - a.month_views || b.total_views - a.total_views);

    // 未会員：端末の数と件数だけ（1台ずつは出さない）。無料の上限まで使い切った端末の数も数える
    const guestMonth = new Map<string, number>();
    for (const v of views) if (v.kind === "guest" && v.day.startsWith(month)) guestMonth.set(v.who, (guestMonth.get(v.who) ?? 0) + v.n);
    const guestLimit = limits?.guest ?? 10;
    const guests = {
      devices: guestMonth.size,
      views: [...guestMonth.values()].reduce((a, n) => a + n, 0),
      limit: guestLimit,
      at_limit: [...guestMonth.values()].filter((n) => n >= guestLimit).length,
    };

    // 日ごとに見た会員（その月だけ。件数の多い順）。管理ページで日を押すとメールアドレスが出る
    const emailOf = new Map(users.map((u) => [u.id, u.email]));
    const dailyMembers: Record<string, { id: string; email: string | null; plan: "paid" | "free"; n: number }[]> = {};
    for (const v of views) {
      if (v.kind !== "member" || !v.day.startsWith(month)) continue;
      (dailyMembers[v.day] ??= []).push({ id: v.who, email: emailOf.get(v.who) ?? null, plan: isPaid(v.who) ? "paid" : "free", n: v.n });
    }
    for (const list of Object.values(dailyMembers)) list.sort((a, b) => b.n - a.n);

    const paidCount = accounts.filter((a) => a.plan === "paid").length;
    return json({
      month,
      totals: { members: accounts.length, paid: paidCount, free: accounts.length - paidCount, guests_this_month: guestMonth.size },
      daily,
      daily_members: dailyMembers,
      monthly,
      accounts,
      guests,
    });
  } catch (e) {
    return json({ error: String((e as Error).message) }, 502);
  }
}
