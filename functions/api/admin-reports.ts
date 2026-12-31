/**
 * 管理ページの「指摘」（管理者だけ）
 *   GET  /api/admin-reports?status=new|hold|applied|partial|discarded|all   指摘の一覧（新しい順・200件まで。送った会員のメール付き）
 *   POST /api/admin-reports   body = { id, action, changes?, note? }
 *     action: "apply"   changes の中で include が true の項目を、修正後（after）の値で反映する（上書きの表に書く）。
 *                       全部をそのまま反映したら applied、外した・書き換えた項目があれば partial
 *             "hold"    保留（あとで見る）
 *             "discard" 破棄
 *             "apply_sure" 管理者が地図から送った指摘（画面が先に利用者の権限で保存したもの）の、sure の付いた項目
 *                       （確実・確認なしで反映）を上書きの表に書き、sure_applied を付ける。body = { action, building_id, changes }。
 *                       全部の項目が確実なら applied、ほかは新着のまま
 *                       （2026-12-02 ユーザー指示「この指摘は絶対正しいから見なくても大丈夫」のチェック）
 * 採用（applied・partial）になった指摘が、送った月に REWARD_COUNT 件に届いた会員には、翌月の有料プランを無料で付ける（plan_grants）
 */
import { normalizePeriod } from "../../src/domain/period";
import { json, requireAdmin, sbHeaders, stripe, trustedReporter, type Ctx, type Env } from "./_lib";

/** この数だけ採用されたら翌月無料 */
export const REWARD_COUNT = 5;
/** 有料プランの月額（払っている会員のごほうびで差し引く額） */
export const MONTH_PRICE_JPY = 980;

export interface Change {
  field: "name" | "completion_year" | "company" | "height" | "levels" | "basement" | "note";
  role?: string | null;
  role_label?: string | null;
  action: "change" | "add" | "remove";
  before?: string | null;
  after?: string | null;
  floors?: string | null;
  /** 会社が関わっていた期間（"2019" か "2019-04"）。形が違えば付けない */
  valid_from?: string | null;
  valid_to?: string | null;
  include?: boolean;
  /** 管理者が「確実（確認なしですぐ反映）」にした項目 */
  sure?: boolean;
  /** 送信と同時に反映済み（管理ページで反映しても二重に書かない） */
  sure_applied?: boolean;
}

async function sb(env: Env, path: string, init: RequestInit = {}) {
  const r = await fetch(`${env.SUPABASE_URL}${path}`, { ...init, headers: { ...sbHeaders(env), "content-type": "application/json", ...(init.headers ?? {}) } });
  const text = await r.text();
  if (!r.ok) throw new Error(`Supabase ${r.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

const clip = (s: unknown, n = 200) => (s === null || s === undefined ? null : String(s).trim().slice(0, n) || null);

/** 反映する項目を上書きの表の行にする（不正な項目は捨てる） */
export function overrideRows(buildingKey: string, reportId: number, changes: Change[]) {
  return changes
    .filter((c) => c.include !== false && !c.sure_applied)
    .filter((c) => ["name", "completion_year", "company", "height", "levels", "basement", "note"].includes(c.field) && ["change", "add", "remove"].includes(c.action))
    // 竣工年・高さ・階数は数字だけ
    .filter((c) => {
      if (c.action === "remove") return true;
      const v = String(c.after ?? "").normalize("NFKC").trim();
      if (c.field === "completion_year") return /^\d{4}(-\d{1,2})?$/.test(v);
      return !["height", "levels", "basement"].includes(c.field) || /^\d+$/.test(v);
    })
    // note は「わからない理由」だけ受け取る（src/domain/unknownReasons.ts。2026-12-31）
    .filter((c) => c.field !== "note" || (c.action === "add" && /^わからない理由：./.test(String(c.after ?? "").trim())))
    .filter((c) => c.action === "remove" || clip(c.after))
    .map((c) => ({
      building_key: buildingKey.replace(/^osm:/, "").slice(0, 200),
      field: c.field,
      role: c.field === "company" ? clip(c.role, 40) : null,
      action: c.action,
      before: clip(c.before),
      after: c.action === "remove" ? null : clip(c.field === "note" ? c.after : String(c.after ?? "").normalize("NFKC")),
      floors: c.field === "company" && c.action !== "remove" ? clip(c.floors, 60) : null,
      valid_from: c.field === "company" && c.action !== "remove" ? normalizePeriod(c.valid_from) : null,
      valid_to: c.field === "company" && c.action !== "remove" ? normalizePeriod(c.valid_to) : null,
      report_id: reportId,
    }));
}

/** 送られた内容のまま全部反映したか（外した・書き換えた項目があれば一部反映） */
export function isWholeApply(original: Change[], edited: Change[]): boolean {
  if (original.length !== edited.length) return false;
  const same = (a: unknown, b: unknown) => (a || null) === (b || null);
  // 送信と同時に反映済みの項目（確実）は、そのまま反映したものとして数える
  return edited.every(
    (c, i) => c.sure_applied || (c.include !== false && same(c.after, original[i].after) && same(c.valid_from, original[i].valid_from) && same(c.valid_to, original[i].valid_to)),
  );
}

/** 日本時間の翌月の末日（YYYY-MM-DD） */
export function endOfNextMonthJst(now = Date.now()): string {
  const d = new Date(now + 9 * 3600_000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0)).toISOString().slice(0, 10);
}

/**
 * 送られた項目のうち「確実」のものを、反映する分（上書きの表の行）と反映済みの印を付けた項目一覧に分ける。
 * 形が正しくない項目（数字でない竣工年など）は確実でも反映せず、管理ページで見る
 */
export function splitSure(buildingKey: string, reportId: number, changes: Change[]) {
  const marked: Change[] = [];
  const rows: ReturnType<typeof overrideRows> = [];
  for (const c of changes) {
    const r = c.sure ? overrideRows(buildingKey, reportId, [{ ...c, include: true }]) : [];
    if (r.length) {
      rows.push(...r);
      marked.push({ ...c, sure_applied: true });
    } else marked.push(c);
  }
  const allDone = marked.length > 0 && marked.every((c) => c.sure_applied);
  return { rows, marked, allDone };
}

/** 送った項目を比べるための形（確実の印と、反映済みの印は比べない） */
const sig = (cs: Change[]) => JSON.stringify(cs.map((c) => [c.field, c.role ?? null, c.action, c.before ?? null, c.after ?? null, c.valid_from ?? null, c.valid_to ?? null]));

/**
 * 管理者が地図から送った指摘のうち、「確実」の項目をすぐ反映する（2026-12-03 作り直し）。
 * 指摘そのものは画面が利用者の権限で先に保存する（ここでは書き足さない。service_role に追加の権限がないため）。
 * ここでは、その管理者が10分以内に同じ建物へ送った「新着」の指摘のうち、送った項目が同じものを1件だけ探し、
 * その指摘だけを更新する（ほかの指摘は読むだけで、書き換えも削除もしない）
 */
async function applySureToLatest(env: Env, userId: string, body: { building_id?: unknown; changes?: unknown }) {
  const buildingId = clip(body.building_id);
  const changes = (Array.isArray(body.changes) ? body.changes : []) as Change[];
  if (!buildingId || !changes.some((c) => c.sure)) return json({ error: "確実の項目がありません" }, 400);
  try {
    const since = new Date(Date.now() - 10 * 60_000).toISOString();
    const list = (await sb(
      env,
      `/rest/v1/building_reports?select=id,changes,message,status,created_at&user_id=eq.${encodeURIComponent(userId)}&building_id=eq.${encodeURIComponent(buildingId)}&status=eq.new&created_at=gte.${encodeURIComponent(since)}&order=created_at.desc&limit=5`,
    )) as { id: number; changes: Change[] | null; message?: string | null }[];
    const want = sig(changes);
    const report = list.find((r) => Array.isArray(r.changes) && sig(r.changes) === want && !r.changes.some((c) => c.sure_applied));
    if (!report) return json({ error: "保存した指摘が見つかりませんでした（指摘は保存されています。管理ページで反映してください）" }, 404);
    const { rows, marked, allDone: allSure } = splitSure(buildingId, report.id, report.changes!);
    const allDone = allSure && !report.message?.trim();
    if (rows.length) await sb(env, `/rest/v1/building_overrides`, { method: "POST", body: JSON.stringify(rows) });
    // 全部の項目が確実なら反映済みにする。ただし詳細欄に文章があれば「新着」に残す（テナントなど、項目で送れない内容が埋もれていたため。2026-12-30）。更新するのはこの指摘だけ
    await sb(env, `/rest/v1/building_reports?id=eq.${report.id}&status=eq.new`, {
      method: "PATCH",
      body: JSON.stringify({
        changes: marked,
        ...(allDone ? { status: "applied", reviewed_at: new Date().toISOString() } : {}),
        admin_note: rows.length ? `確実の${rows.length}項目は送信と同時に反映` : null,
      }),
    });
    return json({ ok: true, id: report.id, applied: rows.length, status: allDone ? "applied" : "new" });
  } catch (e) {
    return json({ error: String((e as Error).message) }, 502);
  }
}

export async function onRequestGet({ request, env }: Ctx) {
  const admin = await requireAdmin(request, env);
  if (admin instanceof Response) return admin;
  const status = new URL(request.url).searchParams.get("status") ?? "new";
  // sure：確実で送信と同時に反映した項目がある指摘（状態は問わない。2026-12-06 ユーザー指示「反映した確定情報一覧のタブ」）
  const filter =
    status === "all" ? "" : status === "sure" ? `&changes=cs.${encodeURIComponent(JSON.stringify([{ sure_applied: true }]))}` : `&status=eq.${encodeURIComponent(status)}`;
  try {
    const reports = (await sb(env, `/rest/v1/building_reports?select=*&order=created_at.desc&limit=200${filter}`)) as any[];
    // 送った会員のメール（会員だけ）
    const ids = [...new Set(reports.map((r) => r.user_id).filter(Boolean))] as string[];
    const emails = new Map<string, string | null>();
    await Promise.all(
      ids.map(async (id) => {
        const u = await sb(env, `/auth/v1/admin/users/${id}`).catch(() => null);
        emails.set(id, u?.email ?? null);
      }),
    );
    return json({ reports: reports.map((r) => ({ ...r, email: r.user_id ? (emails.get(r.user_id) ?? null) : null })), reward_count: REWARD_COUNT });
  } catch (e) {
    return json({ error: String((e as Error).message) }, 502);
  }
}

export async function onRequestPost({ request, env }: Ctx) {
  const body = (await request.json().catch(() => ({}))) as { id?: number; action?: string; changes?: Change[]; note?: string; building_id?: string };
  // 古い版の画面（2026-12-03 より前）は「submit」で送ってくる。何も保存せず、再読み込みを頼む
  if (body.action === "submit") return json({ error: "画面が古い版です。ページを再読み込みしてから、もう一度送ってください（この指摘はまだ保存されていません）" }, 409);
  // 確実の項目のすぐ反映は、管理者と、管理者が付けた会員だけ（2026-12-03 ユーザー指示）
  if (body.action === "apply_sure") {
    const t = await trustedReporter(request, env);
    if (!t) return json({ error: "確実で送れるのは、管理者と管理者が許可したアカウントだけです" }, 403);
    return applySureToLatest(env, t.id, body as { building_id?: unknown; changes?: unknown });
  }
  const admin = await requireAdmin(request, env);
  if (admin instanceof Response) return admin;
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return json({ error: "指摘の番号が正しくありません" }, 400);
  try {
    const rows = (await sb(env, `/rest/v1/building_reports?id=eq.${id}&select=*`)) as any[];
    const report = rows[0];
    if (!report) return json({ error: "指摘が見つかりません" }, 404);
    const note = clip(body.note, 500);
    const now = new Date().toISOString();
    if (body.action === "hold" || body.action === "discard") {
      await sb(env, `/rest/v1/building_reports?id=eq.${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: body.action === "hold" ? "hold" : "discarded", admin_note: note, reviewed_at: now }),
      });
      return json({ ok: true });
    }
    if (body.action !== "apply") return json({ error: "操作の種類が正しくありません" }, 400);
    const original = (Array.isArray(report.changes) ? report.changes : []) as Change[];
    const edited = (Array.isArray(body.changes) ? body.changes : original) as Change[];
    const add = overrideRows(report.building_id, id, edited);
    if (!add.length) return json({ error: "反映する項目がありません（チェックを入れるか、修正後の値を入れてください）" }, 400);
    await sb(env, `/rest/v1/building_overrides`, { method: "POST", body: JSON.stringify(add) });
    const status = isWholeApply(original, edited) ? "applied" : "partial";
    await sb(env, `/rest/v1/building_reports?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status, admin_note: note, reviewed_at: now }) });

    // ごほうび：送った月に採用された指摘が REWARD_COUNT 件に届いたら、翌月を無料にする
    let rewarded = false;
    if (report.user_id) {
      const month = new Date(Date.parse(report.created_at) + 9 * 3600_000).toISOString().slice(0, 7);
      const [y, m] = month.split("-").map(Number);
      const from = new Date(Date.UTC(y, m - 1, 1) - 9 * 3600_000).toISOString();
      const to = new Date(Date.UTC(y, m, 1) - 9 * 3600_000).toISOString();
      const adopted = (await sb(
        env,
        `/rest/v1/building_reports?user_id=eq.${report.user_id}&status=in.(applied,partial)&created_at=gte.${encodeURIComponent(from)}&created_at=lt.${encodeURIComponent(to)}&select=id`,
      )) as any[];
      // ちょうど規定数に届いたときだけ付ける（それ以上の採用で何度も付けない）
      if (adopted.length === REWARD_COUNT) {
        const sub = ((await sb(env, `/rest/v1/subscriptions?user_id=eq.${report.user_id}&select=status,stripe_customer_id`).catch(() => [])) as any[])[0];
        // 有料プランを払っている会員は、次の請求から1か月分（980円）を差し引く（Stripe の残高に入れる）
        if (sub?.stripe_customer_id && ["active", "trialing", "past_due"].includes(sub.status) && env.STRIPE_SECRET_KEY) {
          await stripe(env, `customers/${encodeURIComponent(sub.stripe_customer_id)}/balance_transactions`, {
            amount: String(-MONTH_PRICE_JPY),
            currency: "jpy",
            description: `指摘${REWARD_COUNT}件の採用（${month}）：翌月分を無料`,
          });
          return json({ ok: true, status, rewarded: true });
        }
        const until = endOfNextMonthJst(Date.UTC(y, m - 1, 15));
        const g = ((await sb(env, `/rest/v1/plan_grants?user_id=eq.${report.user_id}&select=until`).catch(() => [])) as any[])[0];
        // 期限なしや、もっと先までの付与があれば変えない
        if (!g || (g.until !== null && g.until < until)) {
          await sb(env, `/rest/v1/plan_grants?on_conflict=user_id`, {
            method: "POST",
            headers: { prefer: "resolution=merge-duplicates" },
            body: JSON.stringify({ user_id: report.user_id, until, note: `指摘${REWARD_COUNT}件の採用（${month}）` }),
          });
          rewarded = true;
        }
      }
    }
    return json({ ok: true, status, rewarded });
  } catch (e) {
    return json({ error: String((e as Error).message) }, 502);
  }
}
