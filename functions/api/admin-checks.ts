/**
 * 管理ページの「確かめる」（管理者だけ）
 *   GET  /api/admin-checks   確かめた記録の一覧（同じ関係を2度出さないため・正解率の集計用）
 *   POST /api/admin-checks   body = { building_key, role, company, source, estimated, verdict, fix? }
 *     verdict: "ok"（○ 正しい）/ "wrong"（× 間違い → 表示から外す）/ "fixed"（修正 → 正しい会社・役割・階に直す）
 *     fix = { company, role?, floors? }（verdict が fixed のとき）
 * × と修正は building_overrides にも書き、すぐサイトの表示に出す
 */
import { json, requireAdmin, sbHeaders, type Ctx, type Env } from "./_lib";

const ROLES = ["operator", "owner", "developer", "designer", "general_contractor", "property_manager", "other"];
const clip = (s: unknown, n = 200) => (s === null || s === undefined ? null : String(s).trim().slice(0, n) || null);

async function sb(env: Env, path: string, init: RequestInit = {}) {
  const r = await fetch(`${env.SUPABASE_URL}${path}`, { ...init, headers: { ...sbHeaders(env), "content-type": "application/json", ...(init.headers ?? {}) } });
  const text = await r.text();
  if (!r.ok) throw new Error(`Supabase ${r.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

export interface CheckInput {
  building_key?: string;
  role?: string;
  company?: string;
  source?: string | null;
  estimated?: boolean;
  verdict?: string;
  fix?: { company?: string; role?: string; floors?: string | null } | null;
}

/** 確かめた結果から、表示に重ねる修正の行を作る（○ は何も書かない） */
export function overridesForCheck(c: Required<Pick<CheckInput, "building_key" | "role" | "company" | "verdict">> & CheckInput) {
  const key = c.building_key.replace(/^osm:/, "");
  const base = { building_key: key, field: "company", report_id: null } as const;
  if (c.verdict === "wrong") return [{ ...base, role: c.role, action: "remove", before: c.company, after: null, floors: null }];
  if (c.verdict !== "fixed" || !c.fix) return [];
  const to = clip(c.fix.company);
  if (!to) return [];
  const role = c.fix.role && ROLES.includes(c.fix.role) ? c.fix.role : c.role;
  const floors = clip(c.fix.floors, 60);
  // 役割が変わるときは、元の役割から消して新しい役割に足す
  if (role !== c.role)
    return [
      { ...base, role: c.role, action: "remove", before: c.company, after: null, floors: null },
      { ...base, role, action: "add", before: null, after: to, floors },
    ];
  return [{ ...base, role, action: "change", before: c.company, after: to, floors }];
}

export async function onRequestGet({ request, env }: Ctx) {
  const admin = await requireAdmin(request, env);
  if (admin instanceof Response) return admin;
  try {
    const rows = (await sb(env, `/rest/v1/relation_checks?select=building_key,role,company,source,estimated,verdict,fixed_to,checked_at&order=checked_at.desc&limit=10000`)) as unknown[];
    return json({ checks: rows });
  } catch (e) {
    return json({ error: String((e as Error).message) }, 502);
  }
}

export async function onRequestPost({ request, env }: Ctx) {
  const admin = await requireAdmin(request, env);
  if (admin instanceof Response) return admin;
  const b = (await request.json().catch(() => ({}))) as CheckInput;
  const building_key = clip(b.building_key)?.replace(/^osm:/, "");
  const role = clip(b.role, 40);
  const company = clip(b.company);
  if (!building_key || !role || !company || !["ok", "wrong", "fixed"].includes(String(b.verdict))) return json({ error: "内容が足りません" }, 400);
  if (b.verdict === "fixed" && !clip(b.fix?.company)) return json({ error: "修正後の会社名を入れてください" }, 400);
  try {
    const ov = overridesForCheck({ ...b, building_key, role, company, verdict: String(b.verdict) });
    if (ov.length) await sb(env, `/rest/v1/building_overrides`, { method: "POST", body: JSON.stringify(ov) });
    const fixedTo = b.verdict === "fixed" ? [clip(b.fix?.company), b.fix?.role && b.fix.role !== role ? `（役割：${b.fix.role}）` : "", clip(b.fix?.floors, 60) ? `（${clip(b.fix?.floors, 60)}）` : ""].join("") : null;
    await sb(env, `/rest/v1/relation_checks?on_conflict=building_key,role,company`, {
      method: "POST",
      headers: { prefer: "resolution=merge-duplicates" },
      body: JSON.stringify({ building_key, role, company, source: clip(b.source, 40), estimated: !!b.estimated, verdict: b.verdict, fixed_to: fixedTo, checked_at: new Date().toISOString() }),
    });
    return json({ ok: true });
  } catch (e) {
    return json({ error: String((e as Error).message) }, 502);
  }
}
