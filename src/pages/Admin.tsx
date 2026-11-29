/**
 * 管理ページ（#/admin）：未会員・無料会員・有料会員の利用件数を日ごと・月ごと・アカウントごとに見る
 * 中身はサーバー（/api/admin-stats）が管理者かどうかを確かめてから返す。画面側では何も判定しない
 */
import { useEffect, useState } from "react";
import { supabase, useAuth } from "../auth/auth";
import { href } from "../router";
import { monthKey } from "../plan/quota";

type Stat = { people: number; views: number };
type Row = { guest: Stat; free: Stat; paid: Stat };
interface Stats {
  month: string;
  totals: { members: number; paid: number; free: number; guests_this_month: number };
  daily: ({ day: string } & Row)[];
  monthly: ({ month: string } & Row)[];
  accounts: { email: string | null; plan: "paid" | "free"; status: string | null; month_views: number; total_views: number; created_at: string; last_sign_in_at: string | null }[];
  guests: { id: string; month_views: number }[];
}

/** 管理ページの集計をもらう。check なら管理者かどうかだけ */
export async function fetchAdmin(query: string): Promise<{ ok: boolean; status: number; data: any }> {
  const token = (await supabase()?.auth.getSession())?.data.session?.access_token;
  if (!token) return { ok: false, status: 401, data: { error: "ログインしてください" } };
  try {
    const r = await fetch(`/api/admin-stats${query}`, { headers: { authorization: `Bearer ${token}` } });
    return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
  } catch {
    return { ok: false, status: 0, data: { error: "回線を確かめてください" } };
  }
}

const date = (s: string | null) => (s ? new Date(s).toLocaleDateString("ja-JP") : "—");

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

export function AdminPage() {
  const auth = useAuth();
  const [month, setMonth] = useState(monthKey());
  const [stats, setStats] = useState<Stats | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
  }, [auth.userId, month]);

  const sum = stats?.daily.reduce(
    (a, d) => ({ guest: a.guest + d.guest.views, free: a.free + d.free.views, paid: a.paid + d.paid.views }),
    { guest: 0, free: 0, paid: 0 },
  );
  const monthRow = stats?.monthly.find((m) => m.month === stats.month);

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
                <p className="muted small">件数は、建物の会社の情報を開いた数です（同じ建物は月に1件）。有料・無料は今の契約状態で分けています。</p>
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

                <h2>日ごと（{stats.month}）</h2>
                <div className="admin__scroll">
                  <table className="admin-table">
                    <StatHead first="日" />
                    <tbody>
                      {stats.daily.map((d) => (
                        <tr key={d.day}>
                          <td>{Number(d.day.slice(8))}日</td>
                          <StatCells r={d} />
                        </tr>
                      ))}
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

                <h2>アカウントごと（{stats.accounts.length}人）</h2>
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
                      {stats.accounts.map((a, i) => (
                        <tr key={`${a.email}-${i}`}>
                          <td>{a.email ?? "—"}</td>
                          <td>{a.plan === "paid" ? "有料" : a.status ? `無料（${a.status}）` : "無料"}</td>
                          <td>{a.month_views}</td>
                          <td>{a.total_views}</td>
                          <td>{date(a.created_at)}</td>
                          <td>{date(a.last_sign_in_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <h2>未会員の端末ごと（{stats.month}、多い順に50件まで）</h2>
                {stats.guests.length === 0 ? (
                  <p className="muted">まだありません。</p>
                ) : (
                  <div className="admin__scroll">
                    <table className="admin-table admin-table--left">
                      <thead>
                        <tr>
                          <th>端末の番号（先頭8文字）</th>
                          <th>件数</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stats.guests.map((g) => (
                          <tr key={g.id}>
                            <td>{g.id}</td>
                            <td>{g.month_views}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
