/**
 * 会社が関わっていた期間（2026-11-30 ユーザー指示：「○年までは A、○年からは B」が分かるように、どの建物・役割でも同じ書き方で出す）
 * - 値は "2019"（年だけ）か "2019-04"（年と月）。元データの "2019-03-31"（日付）もそのまま読める
 * - 表示：いつからだけ →「2019年から」、いつまでだけ →「2019年まで」、両方 →「1989年〜2019年」
 * - いつまでが今より前なら「以前」の会社（今の会社のあとに出す）
 */

/** 送る・保存する値の形（年4けた、月は任意で1〜12） */
export const PERIOD_RE = /^(\d{4})(?:-(\d{1,2}))?$/;

/** 入力を "2019" / "2019-04" にそろえる。形が違えば null */
export function normalizePeriod(v: unknown): string | null {
  const s = String(v ?? "").normalize("NFKC").trim();
  if (!s) return null;
  const m = s.match(PERIOD_RE);
  if (!m || Number(m[1]) < 1800 || Number(m[1]) > 2100) return null;
  if (!m[2]) return m[1];
  const mo = Number(m[2]);
  return mo >= 1 && mo <= 12 ? `${m[1]}-${String(mo).padStart(2, "0")}` : null;
}

/** "2019" → 2019年、"2019-04" / "2019-04-01" → 2019年4月 */
export function formatYm(v: string | null | undefined): string {
  if (!v) return "";
  const m = v.match(/^(\d{4})(?:-(\d{1,2}))?/);
  if (!m) return v;
  return m[2] ? `${m[1]}年${Number(m[2])}月` : `${m[1]}年`;
}

/** 期間の表示（どちらもなければ空） */
export function formatPeriod(from: string | null | undefined, to: string | null | undefined): string {
  if (from && to) return `${formatYm(from)}〜${formatYm(to)}`;
  if (from) return `${formatYm(from)}から`;
  if (to) return `${formatYm(to)}まで`;
  return "";
}

/** いつまでが今より前か（年だけなら、その年が終わるまでは今の会社とみなす） */
export function isEnded(to: string | null | undefined, now = new Date()): boolean {
  if (!to) return false;
  const m = to.match(/^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = m[2] ? Number(m[2]) : 12;
  const ny = now.getFullYear();
  const nm = now.getMonth() + 1;
  return y < ny || (y === ny && mo < nm);
}

/** いつからがいつまでより後になっていないか */
export function periodOrderOk(from: string | null | undefined, to: string | null | undefined): boolean {
  if (!from || !to) return true;
  const key = (v: string) => {
    const m = v.match(/^(\d{4})(?:-(\d{1,2}))?/);
    return m ? Number(m[1]) * 100 + (m[2] ? Number(m[2]) : 0) : 0;
  };
  return key(from) <= key(to) || key(from) - (key(from) % 100) === key(to) - (key(to) % 100);
}
