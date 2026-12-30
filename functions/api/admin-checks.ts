/**
 * 管理ページの「確かめる」（管理者だけ）
 *   GET  /api/admin-checks   確かめた記録の一覧（同じ関係を2度出さないため・正解率の集計用）
 *   POST /api/admin-checks   body = { building_key, role, company, source, estimated, verdict, fix? }
 *     verdict: "ok"（○ 正しい）/ "wrong"（× 間違い → 表示から外す）/ "fixed"（修正 → 正しい会社・役割・階に直す）
 *     fix = { company, role?, floors? }（verdict が fixed のとき）
 * × と修正は building_overrides にも書き、すぐサイトの表示に出す
 * role = "name" は高い建物の未確認の名前（company に名前。× は名前を外し、修正は名前を直す。2026-12-06）
 */
import { json, requireAdmin, sbHeaders, type Ctx, type Env } from "./_lib";

const ROLES = ["operator", "owner", "developer", "designer", "general_contractor", "property_manager", "tenant", "other"];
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
  // 高い建物の名前（Web で調べた未確認の名前。role = "name"、company = 名前。2026-12-06）：× は名前を外し、修正は名前を直す
  if (c.role === "name") {
    const nb = { building_key: key, field: "name", role: null, floors: null, report_id: null } as const;
    if (c.verdict === "wrong") return [{ ...nb, action: "remove", before: c.company, after: null }];
    const to = c.verdict === "fixed" ? clip(c.fix?.company) : null;
    return to ? [{ ...nb, action: "change", before: c.company, after: to }] : [];
  }
  // 階数と高さの矛盾（role = "height"、company = "矛盾"。2026-12-09）：○ は記録だけ、修正は fix.company = "高さm/階数"（階数は省略可）で高さ・階数を直す
  if (c.role === "height") {
    if (c.verdict !== "fixed") return [];
    const m = String(c.fix?.company ?? "").match(/^\s*(\d{1,3}(?:\.\d)?)\s*(?:\/\s*(\d{1,3}))?\s*$/);
    if (!m) return [];
    const hb = { building_key: key, role: null, floors: null, report_id: null, action: "change", before: null } as const;
    return [{ ...hb, field: "height", after: m[1] }, ...(m[2] ? [{ ...hb, field: "levels", after: m[2] }] : [])];
  }
  // 調査で保留にした関係（role = "hold:<役割>"、company = 新しい会社。2026-12-09）：○ は採用（その役割に会社を足す）、× は却下（記録だけ）
  if (c.role.startsWith("hold:")) {
    const real = c.role.slice(5);
    if (c.verdict !== "ok" || !ROLES.includes(real)) return [];
    return [{ building_key: key, field: "company", report_id: null, role: real, action: "add", before: null, after: c.company, floors: null }];
  }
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
    // サーバーは1回に1,000行までしか返さないので、1,000行ずつ全部読む（2026-12-06 点検）
    const rows: unknown[] = [];
    for (let offset = 0; ; offset += 1000) {
      const page = (await sb(env, `/rest/v1/relation_checks?select=building_key,role,company,source,estimated,verdict,fixed_to,checked_at&order=checked_at.desc,building_key,role,company&limit=1000&offset=${offset}`)) as unknown[];
      rows.push(...page);
      if (page.length < 1000) break;
    }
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

/**
 * DELETE /api/admin-checks  body = { building_key, role, company }（2026-12-06）
 * 確かめた記録を取り消す。いまは高い建物の名前（role = "name"）だけ：× や修正で書いた名前の修正を消して、元の名前に戻す
 */
export async function onRequestDelete({ request, env }: Ctx) {
  const admin = await requireAdmin(request, env);
  if (admin instanceof Response) return admin;
  const b = (await request.json().catch(() => ({}))) as CheckInput;
  const building_key = clip(b.building_key)?.replace(/^osm:/, "");
  const role = clip(b.role, 40);
  const company = clip(b.company);
  const hold = role?.startsWith("hold:") ? role.slice(5) : null;
  if (!building_key || (role !== "name" && !hold) || !company) return json({ error: "取り消せるのは名前・保留の記録だけです" }, 400);
  try {
    const q = (k: string, v: string) => `${k}=eq.${encodeURIComponent(v)}`;
    // 保留の採用で足した会社を外す（却下は何も書いていないので記録だけ消える）
    if (hold) await sb(env, `/rest/v1/building_overrides?${q("building_key", building_key)}&field=eq.company&${q("role", hold)}&action=eq.add&${q("after", company)}&report_id=is.null`, { method: "DELETE" });
    else
    await sb(env, `/rest/v1/building_overrides?${q("building_key", building_key)}&field=eq.name&${q("before", company)}&report_id=is.null`, { method: "DELETE" });
    await sb(env, `/rest/v1/relation_checks?${q("building_key", building_key)}&${q("role", role!)}&${q("company", company)}`, { method: "DELETE" });
    return json({ ok: true });
  } catch (e) {
    return json({ error: String((e as Error).message) }, 502);
  }
}
