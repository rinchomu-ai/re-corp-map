/**
 * 無料で見られる件数（月ごと）
 *
 * - 建物の「会社の情報」（運営・所有・設計・施工など）を開いた件数を月ごとに数える。同じ建物は月に何度開いても1件
 * - 上限：ログインなし（ゲスト）と無料会員で別。有料プラン（active・trialing）は無制限で、数えない
 * - 上限の値は Supabase の app_settings 表（key = 'free_limits'、value = {"guest":10,"member":30}）から読む。
 *   管理画面で書き換えれば、公開し直さずに変えられる。読めないときは DEFAULT_LIMITS
 * - 数えた記録：ゲストはこの端末（localStorage）、会員は Supabase の building_views 表（本人の行だけ読み書きできる）
 * - 月の切り替えは日本時間の1日
 * 注意：画面の上での制限。データファイルを直接開けば見られる（本格的に守るにはサーバー経由の配信が要る）
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { supabase, useAuth } from "../auth/auth";

export interface FreeLimits {
  guest: number;
  member: number;
}
export const DEFAULT_LIMITS: FreeLimits = { guest: 10, member: 30 };

/** 日本時間の年月（例: 2026-11） */
export function monthKey(now = Date.now()): string {
  return new Date(now + 9 * 3600_000).toISOString().slice(0, 7);
}

/** app_settings の値を確かめて上限にする（数でない・負の値は既定値に戻す） */
export function parseLimits(v: unknown): FreeLimits {
  const o = (v ?? {}) as Partial<Record<keyof FreeLimits, unknown>>;
  const n = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.floor(x) : d);
  return { guest: n(o.guest, DEFAULT_LIMITS.guest), member: n(o.member, DEFAULT_LIMITS.member) };
}

/** その建物の会社の情報を見せてよいか（見たことのある建物はいつでも見られる） */
export function canView(seen: ReadonlySet<string>, key: string, limit: number, unlimited: boolean): boolean {
  return unlimited || seen.has(key) || seen.size < limit;
}

const guestStoreKey = (month: string) => `rcm-views-${month}`;
function readGuest(month: string): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(guestStoreKey(month)) ?? "[]");
    return new Set(Array.isArray(v) ? v.map(String) : []);
  } catch {
    return new Set();
  }
}
function writeGuest(month: string, seen: Set<string>) {
  try {
    // 前の月の記録は消す
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith("rcm-views-") && k !== guestStoreKey(month)) localStorage.removeItem(k);
    }
    localStorage.setItem(guestStoreKey(month), JSON.stringify([...seen]));
  } catch {
    /* 保存できない端末では数えない */
  }
}

/** この端末の番号（未会員の閲覧を端末ごとに数えるため。名前やメールとは結び付かない） */
export function visitorId(): string {
  try {
    let id = localStorage.getItem("rcm-visitor");
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("rcm-visitor", id);
    }
    return id;
  } catch {
    return "";
  }
}

export interface QuotaState {
  /** 有料プランなど、数えない状態 */
  unlimited: boolean;
  /** 会員としての上限か（false ならゲストの上限） */
  member: boolean;
  limit: number;
  /** 無料会員の上限（ゲストへの案内用） */
  memberLimit: number;
  used: number;
  remaining: number;
  /** 記録を読み終えたか（読み終えるまでは隠さない・数えない） */
  ready: boolean;
  canView: (key: string) => boolean;
  /** 今月もう会社の情報を開いた建物か（有料なら常に true） */
  hasSeen: (key: string) => boolean;
  /** 今月もう開いた建物のキーの一覧（有料なら空） */
  seenKeys: readonly string[];
  /** 見たことを記録する（上限内で、まだ数えていない建物だけ） */
  record: (key: string) => void;
}

const UNLIMITED: QuotaState = { unlimited: true, member: false, limit: Infinity, memberLimit: Infinity, used: 0, remaining: Infinity, ready: true, canView: () => true, hasSeen: () => true, seenKeys: [], record: () => {} };
const Ctx = createContext<QuotaState>(UNLIMITED);
export const useQuota = () => useContext(Ctx);

export function QuotaProvider({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  const month = monthKey();
  const [limits, setLimits] = useState<FreeLimits>(DEFAULT_LIMITS);
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const [ready, setReady] = useState(false);
  // 未会員：同じ接続元（IPアドレス）からの上限に届いたか（サーバーが判定。別のブラウザで回避されないように）
  const [ipBlocked, setIpBlocked] = useState(false);
  const member = !!auth.userId;
  const unlimited = !auth.configured || auth.paid;

  // 上限の値（Supabase の app_settings）
  useEffect(() => {
    const sb = supabase();
    if (!sb) return;
    let alive = true;
    sb.from("app_settings")
      .select("value")
      .eq("key", "free_limits")
      .maybeSingle()
      .then(({ data }) => alive && data && setLimits(parseLimits((data as { value?: unknown }).value)));
    return () => {
      alive = false;
    };
  }, []);

  // 今月見た建物の記録（ゲストは端末、会員は Supabase）
  useEffect(() => {
    if (auth.loading || !auth.planLoaded) return;
    setReady(false);
    if (!auth.userId) {
      setSeen(readGuest(month));
      setReady(true);
      return;
    }
    const sb = supabase();
    if (!sb) return;
    let alive = true;
    sb.from("building_views")
      .select("building_key")
      .eq("user_id", auth.userId)
      .eq("month", month)
      .then(({ data, error }) => {
        if (!alive) return;
        setSeen(new Set(((data ?? []) as { building_key: string }[]).map((r) => r.building_key)));
        // 表がない・読めないときは数えない（隠しもしない）
        setReady(!error);
      });
    return () => {
      alive = false;
    };
  }, [auth.loading, auth.planLoaded, auth.userId, month]);

  const limit = member ? limits.member : limits.guest;
  const seenList = useMemo(() => [...seen], [seen]);
  // 見た建物を記録する。有料会員も記録する（上限はかけない）。管理ページの集計に使う
  const record = useCallback(
    (key: string) => {
      if (!auth.configured || !ready) return;
      setSeen((prev) => {
        if (prev.has(key)) return prev;
        if (!auth.paid && prev.size >= limit) return prev;
        const next = new Set(prev).add(key);
        const sb = supabase();
        if (auth.userId) void sb?.from("building_views").insert({ user_id: auth.userId, month, building_key: key }).then(() => {});
        else {
          writeGuest(month, next);
          const vid = visitorId();
          if (vid) void sb?.from("guest_views").insert({ visitor_id: vid, month, building_key: key }).then(() => {});
          // 接続元ごとの上限もサーバーで確かめ、超えていたらこの建物も隠す
          void fetch("/api/guest-view", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key }) })
            .then((r) => (r.ok ? r.json() : { allowed: true }))
            .then((j: { allowed?: boolean }) => {
              if (j.allowed !== false) return;
              setIpBlocked(true);
              setSeen((p2) => {
                const n2 = new Set(p2);
                n2.delete(key);
                writeGuest(month, n2);
                return n2;
              });
            })
            .catch(() => {});
        }
        return next;
      });
    },
    [auth.configured, auth.paid, ready, limit, auth.userId, month],
  );

  const value = useMemo<QuotaState>(() => {
    // 有料会員は上限なし。ただし記録はする（未設定のときは記録もしない）
    if (unlimited) return auth.configured ? { ...UNLIMITED, record } : UNLIMITED;
    return {
      unlimited: false,
      member,
      limit,
      memberLimit: limits.member,
      used: Math.min(seen.size, limit),
      remaining: ipBlocked && !auth.userId ? 0 : Math.max(0, limit - seen.size),
      ready,
      canView: (key) => !ready || (ipBlocked && !auth.userId ? seen.has(key) : canView(seen, key, limit, false)),
      hasSeen: (key) => seen.has(key),
      seenKeys: seenList,
      record,
    };
  }, [unlimited, auth.configured, auth.userId, ipBlocked, member, limit, limits.member, seen, seenList, ready, record]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/**
 * 建物1件ぶんの見てよいかの判定。hasInfo（会社の情報がある）ときだけ数える。
 * 返り値が true なら会社の情報を隠す
 */
export function useLocked(key: string | null | undefined, hasInfo: boolean): boolean {
  const q = useQuota();
  const allowed = !key || !hasInfo || q.canView(key);
  useEffect(() => {
    if (key && hasInfo && allowed) q.record(key);
  }, [key, hasInfo, allowed, q.record]); // eslint-disable-line react-hooks/exhaustive-deps
  return !allowed;
}
