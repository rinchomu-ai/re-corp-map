/**
 * 無料の制限の設定（Supabase の app_settings 表、key = free_limits）の形と検査。画面とサーバー（/api/admin-limits）の両方で使う
 */
export interface LimitSettings {
  /** 未会員が会社の情報を見られる件数（月） */
  guest: number;
  /** 同じ接続元（IPアドレス）からの未会員の合計（月）。null は guest × 3 */
  guest_ip: number | null;
  /** 無料会員が見られる件数（月） */
  member: number;
  /** 採用された指摘1件ごとに増える件数 */
  report_bonus: number;
  /** 会社で絞り込んだとき、地図と一覧に出す建物の数。null は制限なし */
  filter: number | null;
}
export const LIMIT_MAX = 1_000_000;
export const LIMIT_FIELDS: { key: keyof LimitSettings; label: string; unit: string; min: number; empty?: string }[] = [
  { key: "guest", label: "未会員（ログインなし）", unit: "件／月", min: 0 },
  { key: "guest_ip", label: "未会員：同じ接続元の合計", unit: "件／月", min: 0, empty: "空欄なら未会員の3倍" },
  { key: "member", label: "無料会員", unit: "件／月", min: 0 },
  { key: "report_bonus", label: "採用された指摘1件ごとの追加", unit: "件", min: 0 },
  { key: "filter", label: "会社で絞り込んだときの建物の数", unit: "件", min: 1, empty: "空欄なら制限なし" },
];

const whole = (x: unknown, min: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= min && x <= LIMIT_MAX;

/** 保存してよい値か確かめる。おかしい値は直さず、理由を返す */
export function checkLimitSettings(v: unknown): { value: LimitSettings } | { error: string } {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const out: Record<string, number | null> = {};
  for (const f of LIMIT_FIELDS) {
    const x = o[f.key];
    if (x === null && f.empty) out[f.key] = null;
    else if (whole(x, f.min)) out[f.key] = x;
    else return { error: `「${f.label}」は${f.min}以上の整数で入れてください${f.empty ? `（${f.empty}）` : ""}` };
  }
  return { value: out as unknown as LimitSettings };
}

/** 保存されている値を、画面に出す形にする（無い・おかしい値は、サイトが実際に使う既定の値） */
export function readLimitSettings(v: unknown): LimitSettings {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const n = <D,>(x: unknown, d: D, min = 0) => (typeof x === "number" && Number.isFinite(x) && x >= min ? Math.floor(x) : d);
  return { guest: n(o.guest, 20), guest_ip: n(o.guest_ip, null), member: n(o.member, 100), report_bonus: n(o.report_bonus, 20), filter: n(o.filter, null, 1) };
}
