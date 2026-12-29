/**
 * 管理ページ（#/admin）：利用件数（日ごと・月ごと・アカウントごと）と会員の管理
 * 中身と操作はサーバー（/api/admin-stats・/api/admin-member）が管理者かどうかを確かめてから行う。画面側では何も判定しない
 */
import { Fragment, useEffect, useRef, useState } from "react";
import { supabase, useAuth } from "../auth/auth";
import { href } from "../router";
import { BuildingKeyLink } from "../components/BuildingKeyLink";
import { monthKey } from "../plan/quota";
import { countNewReports, ReportsPanel } from "./AdminReports";
import { PoiOnlyPanel, usePoiOnlyCount } from "./AdminPoiOnly";
import { ChecksPanel } from "./AdminChecks";
import { TallNamesPanel } from "./AdminTallNames";
import { HeightConflictsPanel } from "./AdminHeightConflicts";
import { HeldPanel } from "./AdminHeld";
import { GuestVisitorsPanel } from "./AdminGuests";
import { LimitsPanel } from "./AdminLimits";

type Stat = { people: number; views: number };
type Row = { guest: Stat; free: Stat; paid: Stat };
export interface Account {
  id: string;
  email: string | null;
  email_confirmed: boolean;
  banned: boolean;
  grant: { until: string | null; active: boolean } | null;
  plan: "paid" | "free";
  status: string | null;
  month_views: number;
  total_views: number;
  created_at: string;
  last_sign_in_at: string | null;
}
interface Stats {
  month: string;
  totals: { members: number; paid: number; free: number; guests_this_month: number };
  daily: ({ day: string } & Row)[];
  daily_members: Record<string, { id: string; email: string | null; plan: "paid" | "free"; n: number }[]>;
  monthly: ({ month: string } & Row)[];
  accounts: Account[];
  guests: { devices: number; views: number; limit: number; at_limit: number };
}
interface Member {
  id: string;
  email: string | null;
  email_confirmed_at: string | null;
  created_at: string | null;
  last_sign_in_at: string | null;
  banned_until: string | null;
  subscription: { status: string; stripe_customer_id: string | null; current_period_end: string | null } | null;
  history: { id: string; status: string; created: string | null; canceled_at: string | null; current_period_end: string | null }[];
  grant: { until: string | null; note: string | null; created_at: string } | null;
  views: { month: string; building_key: string; viewed_at: string }[];
  is_self: boolean;
  /** 指摘を「確実」で送れるか（false=なし、null=表がまだない） */
  trusted_reporter?: { created_at: string; note: string | null } | false | null;
  is_admin?: boolean;
}

/** 管理用の API を呼ぶ（ログイン中の利用者のトークン付き） */
async function adminApi(path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; data: any }> {
  const token = (await supabase()?.auth.getSession())?.data.session?.access_token;
  if (!token) return { ok: false, status: 401, data: { error: "ログインしてください" } };
  try {
    const r = await fetch(path, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } });
    return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
  } catch {
    return { ok: false, status: 0, data: { error: "回線を確かめてください" } };
  }
}

/** 管理ページの集計をもらう。"?check=1" なら管理者かどうかだけ */
export const fetchAdmin = (query: string) => adminApi(`/api/admin-stats${query}`);

/** 会員の一覧の CSV（Excel で文字化けしないよう先頭に BOM を付ける） */
export function accountsCsv(accounts: Account[], month: string): string {
  const esc = (v: unknown) => {
    const t = v === null || v === undefined ? "" : String(v);
    return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const head = ["メールアドレス", "プラン", "契約の状態", "無料付与の期限", "メール確認", "利用停止", `${month}の件数`, "累計の件数", "登録日", "最終ログイン"];
  const rows = accounts.map((a) => [
    a.email,
    a.plan === "paid" ? "有料" : "無料",
    a.status,
    a.grant ? (a.grant.until ?? "期限なし") : "",
    a.email_confirmed ? "済" : "未",
    a.banned ? "停止中" : "",
    a.month_views,
    a.total_views,
    a.created_at?.slice(0, 10),
    a.last_sign_in_at?.slice(0, 10) ?? "",
  ]);
  return "﻿" + [head, ...rows].map((r) => r.map(esc).join(",")).join("\r\n");
}

function downloadCsv(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const date = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("ja-JP") : "—");

/** 建物の記録のキーから地図のページへのリンク（OSM の建物だけ） */
const buildingHref = (key: string) => {
  const m = key.replace(/^osm:/, "").match(/^(way|relation)\/(\d+)$/);
  return m ? href.sel(`${m[1]}/${m[2]}`) : null;
};

function StatCells({ r }: { r: Row }) {
  return (
    <>
      <td>{r.guest.people}</td>
      <td>{r.guest.views}</td>
      <td>{r.free.people}</td>
      <td>{r.free.views}</td>
      <td>{r.paid.people}</td>
      <td>{r.paid.views}</td>
    </>
  );
}

function StatHead({ first }: { first: string }) {
  return (
    <thead>
      <tr>
        <th rowSpan={2}>{first}</th>
        <th colSpan={2}>未会員（端末）</th>
        <th colSpan={2}>無料会員</th>
        <th colSpan={2}>有料会員</th>
      </tr>
      <tr>
        <th>人数</th>
        <th>件数</th>
        <th>人数</th>
        <th>件数</th>
        <th>人数</th>
        <th>件数</th>
      </tr>
    </thead>
  );
}

/** 会員1人ぶんの詳細と操作 */
function MemberPanel({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const [m, setM] = useState<Member | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [until, setUntil] = useState("");
  const [note, setNote] = useState("");
  const [nonce, setNonce] = useState(0);
  const box = useRef<HTMLElement>(null);
  // 日ごとの一覧などから開いたときも見えるよう、詳細までスクロールする
  useEffect(() => {
    box.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [id]);

  useEffect(() => {
    let alive = true;
    setErr(null);
    void adminApi(`/api/admin-member?id=${encodeURIComponent(id)}`).then((r) => {
      if (!alive) return;
      if (r.ok) setM(r.data as Member);
      else setErr(r.data?.error ?? `読み込めませんでした（${r.status}）`);
    });
    return () => {
      alive = false;
    };
  }, [id, nonce]);

  async function act(action: string, extra: Record<string, unknown>, done: string): Promise<void> {
    setBusy(true);
    setErr(null);
    setMsg(null);
    const r = await adminApi("/api/admin-member", { method: "POST", body: JSON.stringify({ id, action, ...extra }) });
    setBusy(false);
    if (!r.ok) {
      // 続いている契約がある会員の削除は、解約してよいかもう一度聞く
      if (r.data?.needs_cancel && window.confirm("この会員には続いている有料プランの契約があります。Stripe の契約をすぐ解約してから削除しますか？（元に戻せません）"))
        return act(action, { ...extra, cancel_subscription: true }, done);
      setErr(r.data?.error ?? `失敗しました（${r.status}）`);
      return;
    }
    setMsg(r.data?.canceled_subscription ? `${done}（Stripe の契約も解約しました）` : done);
    onChanged();
    if (action === "delete") setDeleted(true);
    else setNonce((n) => n + 1);
  }

  const banned = !!m?.banned_until && Date.parse(m.banned_until) > Date.now();
  return (
    <section className="admin__member" aria-label="会員の詳細" ref={box}>
      <div className="admin__member-head">
        <h2>{m?.email ?? "会員の詳細"}</h2>
        <button className="btn" onClick={onClose}>
          閉じる
        </button>
      </div>
      {err && (
        <p className="account__err" role="alert">
          {err}
        </p>
      )}
      {msg && <p className="account__ok">{msg}</p>}
      {!m ? (
        !err && <p className="muted">読み込み中…</p>
      ) : deleted ? null : (
        <>
          <dl className="kv kv--wide">
            <dt>メールアドレス</dt>
            <dd>{m.email ?? "—"}</dd>
            <dt>メール確認</dt>
            <dd>{m.email_confirmed_at ? `済（${date(m.email_confirmed_at)}）` : "未"}</dd>
            <dt>登録日</dt>
            <dd>{date(m.created_at)}</dd>
            <dt>最終ログイン</dt>
            <dd>{date(m.last_sign_in_at)}</dd>
            <dt>利用停止</dt>
            <dd>{banned ? "停止中" : "なし"}</dd>
            <dt>契約</dt>
            <dd>
              {m.subscription
                ? `${m.subscription.status}${m.subscription.current_period_end ? `（期間の終わり ${date(m.subscription.current_period_end)}）` : ""}`
                : "なし"}
            </dd>
            <dt>無料付与</dt>
            <dd>{m.grant ? `${m.grant.until ? `${m.grant.until}まで` : "期限なし"}${m.grant.note ? `・${m.grant.note}` : ""}` : "なし"}</dd>
            <dt>確実で送れる</dt>
            <dd>
              {m.is_admin
                ? "管理者なので送れる"
                : m.trusted_reporter
                  ? `許可済み（${date(m.trusted_reporter.created_at)}）`
                  : m.trusted_reporter === null
                    ? "設定前（Supabase で supabase/trusted_reporters.sql を実行すると付けられます）"
                    : "なし（「自信あり」の印だけ付けられる）"}
            </dd>
            <dt>会員ID</dt>
            <dd className="small">{m.id}</dd>
          </dl>

          <h3>操作</h3>
          <div className="admin__actions">
            <div className="admin__action-row">
              <label>
                期限{" "}
                <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} aria-label="無料付与の期限（空なら期限なし）" />
              </label>
              <input type="text" value={note} placeholder="メモ（例：取引先の◯◯さん）" maxLength={200} onChange={(e) => setNote(e.target.value)} aria-label="無料付与のメモ" />
              <button className="btn" disabled={busy} onClick={() => {
                  if (window.confirm(`${m.email} に有料プランを無料で付けますか？（期限：${until || "なし"}）`)) void act("grant", { until: until || null, note }, "有料プランを無料で付けました");
                }}>
                有料プランを無料で付ける
              </button>
              {m.grant && (
                <button className="btn" disabled={busy} onClick={() => {
                    if (window.confirm(`${m.email} の無料付与を外しますか？`)) void act("revoke", {}, "無料付与を外しました");
                  }}>
                  無料付与を外す
                </button>
              )}
            </div>
            {!m.is_admin && m.trusted_reporter !== null && (
              <div className="admin__action-row">
                {m.trusted_reporter ? (
                  <button className="btn" disabled={busy} onClick={() => {
                      if (window.confirm(`${m.email} の「確実で送れる」を外しますか？（このあとの指摘は「自信あり」の印だけになります）`)) void act("untrust", {}, "「確実で送れる」を外しました");
                    }}>
                    「確実で送れる」を外す
                  </button>
                ) : (
                  <button className="btn" disabled={busy} onClick={() => {
                      if (window.confirm(`${m.email} が指摘を「確実（確認なしですぐ反映）」で送れるようにしますか？`)) void act("trust", { note }, "「確実で送れる」にしました");
                    }}>
                    指摘を「確実」で送れるようにする
                  </button>
                )}
              </div>
            )}
            {!m.is_self && (
              <div className="admin__action-row">
                {banned ? (
                  <button className="btn" disabled={busy} onClick={() => {
                      if (window.confirm(`${m.email} の利用停止を解きますか？`)) void act("unban", {}, "利用停止を解きました");
                    }}>
                    利用停止を解く
                  </button>
                ) : (
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`${m.email} をログインできなくしますか？（あとで解けます）`)) void act("ban", {}, "利用停止にしました");
                    }}
                  >
                    利用停止にする
                  </button>
                )}
                <button
                  className="btn btn--danger"
                  disabled={busy}
                  onClick={() => {
                    if (window.prompt(`${m.email} の会員登録と記録を削除します。元に戻せません。続けるには「削除」と入力してください`) === "削除")
                      void act("delete", {}, "削除しました");
                  }}
                >
                  会員登録を削除する
                </button>
              </div>
            )}
            <p className="muted small">利用停止は、ログイン中の人には最長1時間ほどで効きます。期限を空にして付けると、期限なしの無料付与になります。返金は Stripe の管理画面で行います。</p>
          </div>

          {m.history.length > 0 && (
            <>
              <h3>Stripe の契約履歴</h3>
              <div className="admin__scroll">
                <table className="admin-table admin-table--left">
                  <thead>
                    <tr>
                      <th>状態</th>
                      <th>申し込み</th>
                      <th>期間の終わり</th>
                      <th>解約</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.history.map((h) => (
                      <tr key={h.id}>
                        <td>{h.status}</td>
                        <td>{date(h.created)}</td>
                        <td>{date(h.current_period_end)}</td>
                        <td>{date(h.canceled_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <h3>
            見た建物（新しい順・{m.views.length}件{m.views.length >= 500 ? "まで" : ""}）
          </h3>
          {m.views.length === 0 ? (
            <p className="muted">まだありません。</p>
          ) : (
            <div className="admin__scroll admin__scroll--short">
              <table className="admin-table admin-table--left">
                <thead>
                  <tr>
                    <th>日時</th>
                    <th>建物</th>
                  </tr>
                </thead>
                <tbody>
                  {m.views.map((v) => {
                    const link = buildingHref(v.building_key);
                    return (
                      <tr key={`${v.month}-${v.building_key}`}>
                        <td>{new Date(v.viewed_at).toLocaleString("ja-JP")}</td>
                        <td>
                          <BuildingKeyLink buildingKey={v.building_key} link={link} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function AdminPage() {
  const auth = useAuth();
  const [month, setMonth] = useState(monthKey());
  const [stats, setStats] = useState<Stats | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [memberId, setMemberId] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [tab, setTab] = useState<"stats" | "reports" | "sure" | "checks" | "names" | "heights" | "held" | "limits" | "poi">("stats");
  // 名前のない建物（「〇〇が入る建物」）の件数
  const poiCount = usePoiOnlyCount();
  // 新着の指摘の件数（タブの頭に出す。反映・保留・破棄したら数え直す）
  const [newReports, setNewReports] = useState<number | null>(null);
  const [reportsTick, setReportsTick] = useState(0);
  useEffect(() => {
    if (!auth.userId) return;
    let alive = true;
    void countNewReports().then((n) => alive && setNewReports(n));
    return () => {
      alive = false;
    };
  }, [auth.userId, reportsTick]);

  useEffect(() => {
    if (!auth.userId) return;
    let alive = true;
    setBusy(true);
    setErr(null);
    void fetchAdmin(`?month=${encodeURIComponent(month)}`).then((r) => {
      if (!alive) return;
      setBusy(false);
      if (r.ok) setStats(r.data as Stats);
      else setErr(r.data?.error ?? `読み込めませんでした（${r.status}）`);
    });
    return () => {
      alive = false;
    };
  }, [auth.userId, month, reload]);

  const sum = stats?.daily.reduce(
    (a, d) => ({ guest: a.guest + d.guest.views, free: a.free + d.free.views, paid: a.paid + d.paid.views }),
    { guest: 0, free: 0, paid: 0 },
  );
  const monthRow = stats?.monthly.find((m) => m.month === stats.month);
  const needle = q.trim().toLowerCase();
  const accounts = stats?.accounts.filter((a) => !needle || (a.email ?? "").toLowerCase().includes(needle)) ?? [];

  return (
    <div className="page" role="dialog" aria-modal="true" aria-label="管理ページ">
      <header className="page__head">
        <a className="page__back" href={href.account()} aria-label="マイページに戻る">
          ← マイページ
        </a>
        <h1 className="page__title">管理ページ</h1>
      </header>
      <div className="page__body admin">
        {!auth.userId ? (
          <p>
            <a href={href.account()}>ログイン</a>してください。
          </p>
        ) : (
          <>
            <div className="admin__tabs" role="tablist">
              <button role="tab" aria-selected={tab === "stats"} className={tab === "stats" ? "btn btn--primary" : "btn"} onClick={() => setTab("stats")}>
                利用状況と会員
              </button>
              <button role="tab" aria-selected={tab === "reports"} className={tab === "reports" ? "btn btn--primary" : "btn"} onClick={() => setTab("reports")}>
                指摘{newReports !== null && <span className={newReports > 0 ? "admin__badge admin__badge--on" : "admin__badge"}>新着{newReports}件</span>}
              </button>
              <button role="tab" aria-selected={tab === "sure"} className={tab === "sure" ? "btn btn--primary" : "btn"} onClick={() => setTab("sure")}>
                確実で反映した指摘
              </button>
              <button role="tab" aria-selected={tab === "checks"} className={tab === "checks" ? "btn btn--primary" : "btn"} onClick={() => setTab("checks")}>
                確かめる
              </button>
              <button role="tab" aria-selected={tab === "names"} className={tab === "names" ? "btn btn--primary" : "btn"} onClick={() => setTab("names")}>
                未確認の名前
              </button>
              <button role="tab" aria-selected={tab === "heights"} className={tab === "heights" ? "btn btn--primary" : "btn"} onClick={() => setTab("heights")}>
                高さの矛盾
              </button>
              <button role="tab" aria-selected={tab === "held"} className={tab === "held" ? "btn btn--primary" : "btn"} onClick={() => setTab("held")}>
                保留
              </button>
              <button role="tab" aria-selected={tab === "limits"} className={tab === "limits" ? "btn btn--primary" : "btn"} onClick={() => setTab("limits")}>
                無料の制限
              </button>
              <button role="tab" aria-selected={tab === "poi"} className={tab === "poi" ? "btn btn--primary" : "btn"} onClick={() => setTab("poi")}>
                名前のない建物{poiCount !== null && <span className="admin__badge">{poiCount.toLocaleString()}件</span>}
              </button>
            </div>
            {tab === "poi" ? (
              <PoiOnlyPanel />
            ) : tab === "reports" ? (
              <ReportsPanel onChanged={() => setReportsTick((n) => n + 1)} />
            ) : tab === "sure" ? (
              <ReportsPanel key="sure" initial="sure" onChanged={() => setReportsTick((n) => n + 1)} />
            ) : tab === "held" ? (
              <HeldPanel />
            ) : tab === "limits" ? (
              <LimitsPanel />
            ) : tab === "heights" ? (
              <HeightConflictsPanel />
            ) : tab === "names" ? (
              <TallNamesPanel />
            ) : tab === "checks" ? (
              <ChecksPanel />
            ) : (
            <>
            <GuestVisitorsPanel />
            <label className="admin__month">
              集計する月{" "}
              <input type="month" value={month} max={monthKey()} onChange={(e) => e.target.value && setMonth(e.target.value)} />
            </label>
            {busy && <p className="muted">読み込み中…</p>}
            {err && (
              <p className="account__err" role="alert">
                {err}
              </p>
            )}
            {stats && sum && monthRow && (
              <>
                <p className="muted small">件数は、建物の会社の情報を開いた数です（同じ建物は月に1件）。有料・無料は今の契約状態で分けています（無料付与も有料に数えます）。</p>
                <div className="admin__tiles">
                  <div className="admin__tile">
                    <div className="admin__label">未会員（今月の端末）</div>
                    <div className="admin__num">{monthRow.guest.people}</div>
                    <div className="admin__sub">{sum.guest}件</div>
                  </div>
                  <div className="admin__tile">
                    <div className="admin__label">無料会員（登録数）</div>
                    <div className="admin__num">{stats.totals.free}</div>
                    <div className="admin__sub">
                      今月 {monthRow.free.people}人・{sum.free}件
                    </div>
                  </div>
                  <div className="admin__tile">
                    <div className="admin__label">有料会員（契約中）</div>
                    <div className="admin__num">{stats.totals.paid}</div>
                    <div className="admin__sub">
                      今月 {monthRow.paid.people}人・{sum.paid}件
                    </div>
                  </div>
                </div>

                <h2>アカウントごと（{stats.accounts.length}人）</h2>
                <div className="admin__toolbar">
                  <input type="search" value={q} placeholder="メールアドレスで探す" onChange={(e) => setQ(e.target.value)} aria-label="メールアドレスで探す" />
                  <button className="btn" onClick={() => downloadCsv(accountsCsv(stats.accounts, stats.month), `members-${stats.month}.csv`)}>
                    CSV で保存
                  </button>
                </div>
                {memberId && <MemberPanel key={memberId} id={memberId} onClose={() => setMemberId(null)} onChanged={() => setReload((n) => n + 1)} />}
                <div className="admin__scroll">
                  <table className="admin-table admin-table--left">
                    <thead>
                      <tr>
                        <th>メールアドレス</th>
                        <th>プラン</th>
                        <th>{stats.month}の件数</th>
                        <th>累計</th>
                        <th>登録日</th>
                        <th>最終ログイン</th>
                      </tr>
                    </thead>
                    <tbody>
                      {accounts.map((a) => (
                        <tr key={a.id} className={`admin__row ${memberId === a.id ? "is-on" : ""}`}>
                          <td>
                            <button className="linkbtn" onClick={() => setMemberId(a.id)}>
                              {a.email ?? "—"}
                            </button>
                            {a.banned && <span className="badge badge--status badge--warn">停止中</span>}
                            {!a.email_confirmed && <span className="muted small">（メール未確認）</span>}
                          </td>
                          <td>{a.plan === "paid" ? (a.grant?.active && !a.status ? "有料（無料付与）" : "有料") : a.status ? `無料（${a.status}）` : "無料"}</td>
                          <td>{a.month_views}</td>
                          <td>{a.total_views}</td>
                          <td>{date(a.created_at)}</td>
                          <td>{date(a.last_sign_in_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {needle && accounts.length === 0 && <p className="muted">見つかりませんでした。</p>}

                <h2>日ごと（{stats.month}）</h2>
                <div className="admin__scroll">
                  <table className="admin-table">
                    <StatHead first="日" />
                    <tbody>
                      {stats.daily.map((d) => {
                        const members = stats.daily_members[d.day] ?? [];
                        return (
                          <Fragment key={d.day}>
                            <tr className={openDay === d.day ? "admin__row is-on" : "admin__row"}>
                              <td>
                                {members.length ? (
                                  <button className="linkbtn" aria-expanded={openDay === d.day} onClick={() => setOpenDay(openDay === d.day ? null : d.day)}>
                                    {Number(d.day.slice(8))}日 {openDay === d.day ? "▲" : "▼"}
                                  </button>
                                ) : (
                                  `${Number(d.day.slice(8))}日`
                                )}
                              </td>
                              <StatCells r={d} />
                            </tr>
                            {openDay === d.day && (
                              <tr>
                                <td colSpan={7} className="admin__day-members">
                                  <div className="muted small">この日に見た会員（{members.length}人・件数の多い順）</div>
                                  <ul>
                                    {members.map((x) => (
                                      <li key={x.id}>
                                        <button className="linkbtn" onClick={() => setMemberId(x.id)}>
                                          {x.email ?? "（削除済みの会員）"}
                                        </button>{" "}
                                        <span className="muted small">
                                          {x.plan === "paid" ? "有料" : "無料"}・{x.n}件
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <h2>月ごと（12か月）</h2>
                <div className="admin__scroll">
                  <table className="admin-table">
                    <StatHead first="月" />
                    <tbody>
                      {[...stats.monthly].reverse().map((m) => (
                        <tr key={m.month}>
                          <td>{m.month}</td>
                          <StatCells r={m} />
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <h2>未会員（{stats.month}）</h2>
                <dl className="kv kv--wide">
                  <dt>端末の数</dt>
                  <dd>{stats.guests.devices}台</dd>
                  <dt>見た件数</dt>
                  <dd>{stats.guests.views}件</dd>
                  <dt>無料の上限まで使った端末</dt>
                  <dd>
                    {stats.guests.at_limit}台（上限 {stats.guests.limit}件）
                  </dd>
                </dl>
              </>
            )}
            </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
