/**
 * 管理ページ「無料の制限」（管理者だけ）
 * GET  /api/admin-limits            → { value }       いまの値（src/plan/limitSettings.ts の形）
 * POST /api/admin-limits { value }  → { ok, value }   値を確かめてから保存。すぐ効く（公開し直さなくてよい）
 * 保存には supabase/admin_limits_2026-12-29.sql（service_role に書き込みの許可）が要る。まだなら needsSql: true を返す
 */
import { checkLimitSettings, readLimitSettings } from "../../src/plan/limitSettings";
import { json, requireAdmin, sbHeaders, type Ctx } from "./_lib";

export async function onRequest({ request, env }: Ctx) {
  const admin = await requireAdmin(request, env);
  if (admin instanceof Response) return admin;
  const base = `${env.SUPABASE_URL}/rest/v1/app_settings`;
  try {
    const cur = await fetch(`${base}?key=eq.free_limits&select=value`, { headers: sbHeaders(env) });
    if (!cur.ok) return json({ error: "いまの値を読めませんでした" }, 502);
    const now = ((await cur.json()) as { value: unknown }[])[0]?.value;
    if (request.method === "GET") return json({ value: readLimitSettings(now) });
    if (request.method !== "POST") return json({ error: "操作が正しくありません" }, 405);
    const body = (await request.json().catch(() => null)) as { value?: unknown } | null;
    const c = checkLimitSettings(body?.value);
    if ("error" in c) return json({ error: c.error }, 400);
    // ここで扱わない項目があれば残す
    const value = { ...(now && typeof now === "object" ? now : {}), ...c.value };
    const r = await fetch(`${base}?on_conflict=key`, {
      method: "POST",
      headers: { ...sbHeaders(env), "content-type": "application/json", prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify({ key: "free_limits", value, updated_at: new Date().toISOString() }),
    });
    if (!r.ok) {
      const text = await r.text();
      if (text.includes("42501")) return json({ needsSql: true, error: "まだ保存できません。Supabase で SQL を1回実行してください" }, 503);
      return json({ error: "保存できませんでした" }, 502);
    }
    const saved = ((await r.json()) as { value: unknown }[])[0]?.value;
    return json({ ok: true, value: readLimitSettings(saved) });
  } catch {
    return json({ error: "通信に失敗しました" }, 502);
  }
}
