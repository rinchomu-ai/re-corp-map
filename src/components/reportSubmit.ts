/**
 * 指摘（building_reports）の送信まわりの共通部分
 * - ReportIssue（誤りを指摘）と NameInline（建物名をその場で入れる）の両方が使う
 * - 指摘はいつも利用者の権限で先に保存し、確実（sure）の項目だけ /api/admin-reports の apply_sure ですぐ反映する
 */
import { supabase } from "../auth/auth";
import { visitorId } from "../plan/quota";
import type { ReportChange } from "./ReportIssue";

/** 管理者か・管理者が許可したアカウントかをサーバーに聞く（期限切れなら更新して一度だけ聞き直す） */
export async function fetchTrust(): Promise<{ trusted: boolean; admin: boolean }> {
  const sb = supabase();
  let token = (await sb?.auth.getSession())?.data.session?.access_token;
  const ask = async (t: string) => {
    const r = await fetch("/api/reporter", { headers: { authorization: `Bearer ${t}` } }).catch(() => null);
    return r?.ok ? await r.json().catch(() => null) : null;
  };
  let d = token ? await ask(token) : null;
  if (!d?.trusted && sb) {
    token = (await sb.auth.refreshSession().catch(() => null))?.data.session?.access_token ?? token;
    if (token) d = (await ask(token)) ?? d;
  }
  return { trusted: !!d?.trusted, admin: !!d?.admin };
}

export interface SubmitInput {
  buildingId: string | number;
  buildingName: string | null;
  changes: ReportChange[];
  message?: string;
  source?: string;
}
export interface SubmitResult {
  ok: boolean;
  /** 保存に失敗したときの理由 */
  error?: string;
  /** すぐ反映できた項目の数 */
  applied: number;
  /** 確実の項目の数 */
  sureCount: number;
  /** 保存はできたが、すぐの反映はできなかったときの理由 */
  applyError?: string;
  /** 反映した（読み直しが要る） */
  reload: boolean;
}

export function buildReportRow(i: SubmitInput) {
  return {
    building_id: String(i.buildingId).replace(/^osm:/, "").slice(0, 200),
    building_name: i.buildingName ? i.buildingName.slice(0, 200) : null,
    kind: "edit",
    changes: i.changes,
    message: i.message?.trim() || null,
    source_url: (i.source ?? "").trim().slice(0, 500) || null,
    visitor_id: visitorId() || null,
  };
}

export async function submitReport(i: SubmitInput): Promise<SubmitResult> {
  const sb = supabase();
  const sureCount = i.changes.filter((c) => c.sure).length;
  if (!sb) return { ok: false, error: "送信の準備ができていません", applied: 0, sureCount, reload: false };
  const row = buildReportRow(i);
  let { error } = await sb.from("building_reports").insert(row);
  if (error && /jwt|token|expired/i.test(error.message)) {
    await sb.auth.refreshSession().catch(() => undefined);
    ({ error } = await sb.from("building_reports").insert(row));
  }
  if (error) return { ok: false, error: error.message, applied: 0, sureCount, reload: false };
  if (!sureCount) return { ok: true, applied: 0, sureCount, reload: false };
  const token = (await sb.auth.getSession()).data.session?.access_token;
  const r = await fetch("/api/admin-reports", {
    method: "POST",
    headers: { authorization: `Bearer ${token ?? ""}`, "content-type": "application/json" },
    body: JSON.stringify({ action: "apply_sure", building_id: row.building_id, changes: i.changes }),
  }).catch(() => null);
  const data = r ? await r.json().catch(() => ({})) : {};
  if (r?.ok) return { ok: true, applied: Number(data?.applied ?? 0), sureCount, reload: true };
  return { ok: true, applied: 0, sureCount, reload: false, applyError: String(data?.error ?? "回線を確かめてください") };
}

/** 店名・施設の種類を表すだけの語（建物名としては弾く） */
const GENERIC = /^(コンビニ|コンビニエンスストア|ローソン|セブン-?イレブン|ファミリーマート|ミニストップ|デイリーヤマザキ|ドラッグストア|薬局|飲食店|レストラン|居酒屋|カフェ|喫茶店|美容室|美容院|理容室|病院|医院|クリニック|歯科|銀行|郵便局|駐車場|店舗|ホテル|マンション|ビル|店|会社|事務所|不明|なし|未登録)$/;

/** 建物名の簡単な検証。問題なければ null、あれば理由 */
export function validateBuildingName(name: string): string | null {
  const v = name.trim();
  if (!v) return "建物名を入れてください";
  if (v.length > 200) return "建物名は200字以内で入れてください";
  if (GENERIC.test(v.normalize("NFKC").replace(/\s+/g, ""))) return "店名や施設の種類だけでは建物名になりません。建物そのものの名前を入れてください";
  return null;
}

/** 建物名の指摘の changes（管理者・許可済みは sure、ほかは confident は付けない） */
export function nameChange(name: string, trusted: boolean): ReportChange[] {
  return [{ field: "name", action: "add", before: null, after: name.trim(), ...(trusted ? { sure: true } : {}) }];
}
