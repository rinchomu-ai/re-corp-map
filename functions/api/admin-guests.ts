/**
 * 管理ページ「未会員の閲覧者数」（管理者だけ）
 * GET  /api/admin-guests                       → { counts, devices, recent, recentLimit }   counts = 端末ごとの人数（今日・7日・30日・累計）と、接続元の参考値
 *                                                 recent = 直近に見られた記録（新しい順・RECENT_VIEWS 件。自分の端末と "ip:" は除く）
 * POST /api/admin-guests { action:"add", visitor_id, label? }   自分の端末として登録（最大5台）
 * POST /api/admin-guests { action:"remove", visitor_id }        登録を解除
 * 表・関数は supabase/admin_guest_visitors_2026-12-16.sql。まだ無いときは { ready:false } を返す（画面は「準備中」）
 */
import { json, requireAdmin, sbHeaders, type Ctx } from "./_lib";

export const MAX_DEVICES = 5;
/** 管理ページに出す「直近に見られた日時」の件数。ここだけ変えれば画面の件数も変わる */
export const RECENT_VIEWS = 10;
export const validDeviceId = (s: unknown): s is string => typeof s === "string" && s.length >= 8 && s.length <= 64 && !s.startsWith("ip:") && /^[\w-]+$/.test(s);

/** 直近に見られた記録を読む guest_views の問い合わせ（自分の端末と、サーバーが付ける "ip:" の記録は除く） */
export function recentViewsQuery(excluded: string[], n = RECENT_VIEWS): string {
  const ids = excluded.filter(validDeviceId);
  const not = ids.length ? `&visitor_id=not.in.(${ids.join(",")})` : "";
  return `guest_views?select=visitor_id,building_key,viewed_at&visitor_id=not.like.ip:*${not}&order=viewed_at.desc&limit=${n}`;
}

export async function onRequest({ request, env }: Ctx) {
  const admin = await requireAdmin(request, env);
  if (admin instanceof Response) return admin;
  const base = `${env.SUPABASE_URL}/rest/v1`;
  const listDevices = async () => {
    const r = await fetch(`${base}/admin_devices?select=visitor_id,label,created_at&order=created_at`, { headers: sbHeaders(env) });
    return r.ok ? ((await r.json()) as { visitor_id: string; label: string | null; created_at: string }[]) : null;
  };
  try {
    if (request.method === "POST") {
      const b = (await request.json().catch(() => ({}))) as { action?: string; visitor_id?: unknown; label?: unknown };
      if (!validDeviceId(b.visitor_id)) return json({ error: "端末の番号が正しくありません" }, 400);
      const devices = await listDevices();
      if (!devices) return json({ ready: false, error: "準備中です（SQL がまだ実行されていません）" }, 503);
      if (b.action === "remove") {
        await fetch(`${base}/admin_devices?visitor_id=eq.${encodeURIComponent(b.visitor_id)}`, { method: "DELETE", headers: sbHeaders(env) });
      } else if (b.action === "add") {
        if (!devices.some((d) => d.visitor_id === b.visitor_id)) {
          if (devices.length >= MAX_DEVICES) return json({ error: `登録できるのは${MAX_DEVICES}台までです。先に解除してください` }, 400);
          const label = typeof b.label === "string" ? b.label.trim().slice(0, 40) || null : null;
          const r = await fetch(`${base}/admin_devices`, {
            method: "POST",
            headers: { ...sbHeaders(env), "content-type": "application/json" },
            body: JSON.stringify({ visitor_id: b.visitor_id, label }),
          });
          if (!r.ok) return json({ error: "登録できませんでした" }, 500);
        }
      } else return json({ error: "操作が正しくありません" }, 400);
      return json({ ok: true, devices: await listDevices() });
    }
    const [devices, c] = await Promise.all([listDevices(), fetch(`${base}/rpc/admin_guest_visitors`, { method: "POST", headers: { ...sbHeaders(env), "content-type": "application/json" }, body: "{}" })]);
    if (!devices || !c.ok) return json({ ready: false });
    const rv = await fetch(`${base}/${recentViewsQuery(devices.map((d) => d.visitor_id))}`, { headers: sbHeaders(env) });
    const rows = rv.ok ? ((await rv.json()) as { visitor_id: string; building_key: string; viewed_at: string }[]) : [];
    // 端末の番号は先頭8文字だけ返す（同じ人かどうかの目安。全部は出さない）
    const recent = rows.map((r) => ({ viewed_at: r.viewed_at, building_key: r.building_key, device: r.visitor_id.slice(0, 8) }));
    return json({ ready: true, counts: await c.json(), devices, recent, recentLimit: RECENT_VIEWS });
  } catch {
    return json({ ready: false });
  }
}
