/**
 * POST /api/guest-view：未会員が会社の情報を開いた建物を、接続元（IPアドレス）ごとにも数える
 * body = { key: 建物のキー, month: "YYYY-MM" }
 * ブラウザの中だけで数えると、別のブラウザやシークレットウィンドウで上限を回避できるため。
 * IPアドレスそのものは保存せず、元に戻せない番号（SHA-256）にして guest_views に "ip:<番号>" として書く。
 * 上限は app_settings の free_limits.guest_ip（なければ未会員の上限 × 3）。同じ建物は何度開いても1件
 * 返り値 { allowed, used, limit }。設定がない・数えられないときは allowed: true（隠しすぎないように）
 */
import { json, sbHeaders, type Ctx, type Env } from "./_lib";

const monthKeyJst = (now = Date.now()) => new Date(now + 9 * 3600_000).toISOString().slice(0, 7);

async function ipHash(ip: string, env: Env): Promise<string> {
  const data = new TextEncoder().encode(`${ip}|re-corp-map|${env.SUPABASE_URL ?? ""}`);
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return [...d].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 接続元ごとの上限（未会員の上限 × 3。app_settings で変えられる） */
export function ipLimit(value: { guest?: unknown; guest_ip?: unknown } | null | undefined): number {
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.floor(x) : null);
  return n(value?.guest_ip) ?? (n(value?.guest) ?? 10) * 3;
}

export async function onRequestPost({ request, env }: Ctx) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ allowed: true });
  const body = (await request.json().catch(() => ({}))) as { key?: string };
  const key = String(body.key ?? "").slice(0, 200);
  if (!key) return json({ error: "建物のキーがありません" }, 400);
  const ip = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  if (!ip) return json({ allowed: true });
  try {
    const month = monthKeyJst();
    const who = `ip:${await ipHash(ip, env)}`;
    const base = `${env.SUPABASE_URL}/rest/v1`;
    const [rows, settings] = await Promise.all([
      fetch(`${base}/guest_views?visitor_id=eq.${encodeURIComponent(who)}&month=eq.${month}&select=building_key`, { headers: sbHeaders(env) }).then((r) => (r.ok ? r.json() : [])) as Promise<{ building_key: string }[]>,
      fetch(`${base}/app_settings?key=eq.free_limits&select=value`, { headers: sbHeaders(env) }).then((r) => (r.ok ? r.json() : [])) as Promise<{ value: any }[]>,
    ]);
    const limit = ipLimit(settings[0]?.value);
    const seen = new Set(rows.map((r) => r.building_key));
    if (seen.has(key)) return json({ allowed: true, used: seen.size, limit });
    if (seen.size >= limit) return json({ allowed: false, used: seen.size, limit });
    await fetch(`${base}/guest_views`, {
      method: "POST",
      headers: { ...sbHeaders(env), "content-type": "application/json", prefer: "resolution=ignore-duplicates" },
      body: JSON.stringify({ visitor_id: who, month, building_key: key }),
    });
    return json({ allowed: true, used: seen.size + 1, limit });
  } catch {
    return json({ allowed: true });
  }
}
