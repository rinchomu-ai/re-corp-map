/**
 * 管理ページの「指摘」タブ：送られた指摘を、項目ごとにそのまま反映・修正して反映・保留・破棄する
 * 反映すると Supabase の building_overrides に書かれ、サイトの表示に上書きされる（/api/admin-reports）
 */
import { useEffect, useState } from "react";
import { supabase } from "../auth/auth";
import { formatPeriod } from "../domain/period";
import { href } from "../router";
import { useReloadOverrides } from "../data/overrides";

interface Change {
  field: "name" | "completion_year" | "company" | "height" | "levels" | "basement" | "note";
  role?: string | null;
  role_label?: string | null;
  action: "change" | "add" | "remove";
  before?: string | null;
  after?: string | null;
  floors?: string | null;
  valid_from?: string | null;
  valid_to?: string | null;
  include?: boolean;
  /** 管理者が「確実」にして、送信と同時に反映した項目 */
  sure_applied?: boolean;
  /** 送った人が「自信あり」にした項目（優先して確認する。2026-12-03） */
  confident?: boolean;
  sure?: boolean;
}
interface Report {
  id: number;
  created_at: string;
  building_id: string;
  building_name: string | null;
  kind: string;
  message: string | null;
  source_url: string | null;
  changes: Change[] | null;
  status: "new" | "applied" | "partial" | "hold" | "discarded";
  admin_note: string | null;
  email: string | null;
  user_id: string | null;
  visitor_id: string | null;
}

const STATUS_LABEL: Record<Report["status"], string> = { new: "新着", hold: "保留", applied: "反映済み", partial: "一部反映", discarded: "破棄" };
const FIELD_LABEL = (c: Change) =>
  c.field === "name" ? "建物名" : c.field === "completion_year" ? "竣工年" : c.field === "height" ? "高さ（m）" : c.field === "levels" ? "階数" : c.field === "basement" ? "地下の階数" : c.field === "note" ? "わからない理由" : `${c.role_label ?? c.role ?? ""}（会社）${c.floors ? `・${c.floors}` : ""}`;
const ACTION_LABEL = { change: "変更", add: "追加", remove: "削除" } as const;

async function api(path: string, init: RequestInit = {}) {
  const token = (await supabase()?.auth.getSession())?.data.session?.access_token;
  if (!token) return { ok: false, data: { error: "ログインしてください" } };
  try {
    const r = await fetch(path, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } });
    return { ok: r.ok, data: await r.json().catch(() => ({})) };
  } catch {
    return { ok: false, data: { error: "回線を確かめてください" } };
  }
}

const buildingLink = (id: string) => {
  const m = id.replace(/^osm:/, "").match(/^(way|relation)\/(\d+)$/);
  return m ? href.sel(`${m[1]}/${m[2]}`) : null;
};

function ReportCard({ r, onDone }: { r: Report; onDone: () => void }) {
  // 送信と同時に反映済み（確実）の項目は、チェックを外して二重に反映しない
  const [rows, setRows] = useState<Change[]>(() => (r.changes ?? []).map((c) => ({ ...c, include: !c.sure_applied })));
  const [note, setNote] = useState(r.admin_note ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const link = buildingLink(r.building_id);
  const reloadOverrides = useReloadOverrides();
  const done = r.status === "applied" || r.status === "partial" || r.status === "discarded";

  async function act(action: "apply" | "hold" | "discard") {
    // 保留以外は、押し間違えないよう確認する
    if (action === "apply") {
      const n = rows.filter((c) => c.include !== false).length;
      if (!window.confirm(`チェックした${n}項目を反映しますか？反映すると、すぐにサイトの表示に出ます。`)) return;
    }
    if (action === "discard" && !window.confirm("この指摘を破棄しますか？")) return;
    setBusy(true);
    setMsg(null);
    const res = await api("/api/admin-reports", { method: "POST", body: JSON.stringify({ id: r.id, action, changes: rows, note }) });
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: res.data?.error ?? "失敗しました" });
    // 反映したら修正の一覧を読み直す（地図に戻ったとき、開き直さなくても表示に出る。2026-12-03）
    if (action === "apply") reloadOverrides();
    setMsg({
      ok: true,
      text:
        action === "apply"
          ? `${res.data?.status === "applied" ? "そのまま反映" : "一部を反映"}しました${res.data?.rewarded ? "（この会員は採用が規定数に届いたので、翌月の有料プランを無料で付けました）" : ""}`
          : action === "hold"
            ? "保留にしました"
            : "破棄しました",
    });
    onDone();
  }

  return (
    <article className="admin__report">
      <div className="admin__member-head">
        <h3 style={{ margin: 0 }}>
          {link ? <a href={link}>{r.building_name ?? r.building_id}</a> : (r.building_name ?? r.building_id)}
        </h3>
        <span className="badge badge--status">{STATUS_LABEL[r.status]}</span>
      </div>
      <p className="muted small">
        {new Date(r.created_at).toLocaleString("ja-JP")}・{r.email ?? (r.user_id ? "（削除済みの会員）" : "未会員")}
        {r.visitor_id && <>・端末 {r.visitor_id.slice(0, 8)}</>}
      </p>
      {rows.length > 0 ? (
        <div className="admin__scroll">
          <table className="admin-table admin-table--left">
            <thead>
              <tr>
                <th>反映</th>
                <th>項目</th>
                <th>種類</th>
                <th>修正前</th>
                <th>修正後（書き換えられます）</th>
                <th>期間（会社だけ・任意）</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c, i) => (
                <tr key={i}>
                  <td>
                    {c.sure_applied ? (
                      <span className="badge badge--status" title="送った人が「確実」にしたので、送信と同時に反映しました">反映済み（確実）</span>
                    ) : (
                      <input
                        type="checkbox"
                        checked={c.include !== false}
                        disabled={done}
                        aria-label="この項目を反映する"
                        onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, include: e.target.checked } : y)))}
                      />
                    )}
                  </td>
                  <td>
                    {FIELD_LABEL(c)}
                    {c.confident && <span className="badge badge--status badge--confident">自信あり</span>}
                  </td>
                  <td>{ACTION_LABEL[c.action]}</td>
                  <td className="report__change-before">{c.before ?? "—"}</td>
                  <td>
                    {c.action === "remove" ? (
                      "（消す）"
                    ) : (
                      <input
                        type="text"
                        value={c.after ?? ""}
                        disabled={done}
                        maxLength={200}
                        aria-label="修正後"
                        onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, after: e.target.value } : y)))}
                      />
                    )}
                  </td>
                  <td>
                    {c.field === "company" && c.action !== "remove" ? (
                      <span className="admin__period">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={c.valid_from ?? ""}
                          disabled={done}
                          maxLength={7}
                          placeholder="いつから"
                          aria-label="いつから（例：2019 か 2019-04）"
                          onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, valid_from: e.target.value } : y)))}
                        />
                        〜
                        <input
                          type="text"
                          inputMode="numeric"
                          value={c.valid_to ?? ""}
                          disabled={done}
                          maxLength={7}
                          placeholder="いつまで"
                          aria-label="いつまで（例：2019 か 2019-04）"
                          onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, valid_to: e.target.value } : y)))}
                        />
                        {(c.valid_from || c.valid_to) && <span className="muted small">{formatPeriod(c.valid_from, c.valid_to)}</span>}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted small">項目ごとの修正はありません（以前の形式の指摘です）。</p>
      )}
      {r.message && <p>詳細：{r.message}</p>}
      {r.source_url && (
        <p className="small">
          出典：
          <a href={r.source_url} target="_blank" rel="noreferrer noopener">
            {r.source_url}
          </a>
        </p>
      )}
      {!done && (
        <div className="admin__action-row">
          <input type="text" value={note} placeholder="管理メモ（任意）" maxLength={500} onChange={(e) => setNote(e.target.value)} aria-label="管理メモ" />
          <button className="btn btn--primary" disabled={busy || !rows.length} onClick={() => void act("apply")}>
            チェックした項目を反映
          </button>
          <button className="btn" disabled={busy} onClick={() => void act("hold")}>
            保留
          </button>
          <button className="btn btn--danger" disabled={busy} onClick={() => void act("discard")}>
            破棄
          </button>
        </div>
      )}
      {msg && <p className={msg.ok ? "account__ok" : "account__err"}>{msg.text}</p>}
    </article>
  );
}

/** 新着（まだ見ていない）指摘の件数。タブの頭に出す。読めないときは null */
export async function countNewReports(): Promise<number | null> {
  const r = await api("/api/admin-reports?status=new");
  return r.ok && Array.isArray(r.data?.reports) ? (r.data.reports as unknown[]).length : null;
}

type PanelStatus = "new" | "hold" | "applied" | "partial" | "discarded" | "all" | "sure";
/** initial="sure" は「確実で反映した指摘」のタブ（送信と同時に反映した項目がある指摘だけ。2026-12-06） */
export function ReportsPanel({ onChanged, initial = "new" }: { onChanged?: () => void; initial?: PanelStatus } = {}) {
  const [status, setStatus] = useState<PanelStatus>(initial);
  const [reports, setReports] = useState<Report[] | null>(null);
  const [reward, setReward] = useState(5);
  const [err, setErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    setErr(null);
    void api(`/api/admin-reports?status=${status}`).then((r) => {
      if (!alive) return;
      if (r.ok) {
        // 「自信あり」「確実」の項目がある指摘を先に（それ以外の順はそのまま。2026-12-03 ユーザー指示）
        const list = r.data.reports as Report[];
        const prio = (x: Report) => Number((x.changes ?? []).some((c) => c.confident || c.sure));
        setReports([...list].sort((a, b) => prio(b) - prio(a)));
        setReward(r.data.reward_count ?? 5);
      } else setErr(r.data?.error ?? "読み込めませんでした");
    });
    return () => {
      alive = false;
    };
  }, [status, reload]);

  return (
    <section aria-label="指摘">
      <div className="admin__toolbar">
        <label>
          表示{" "}
          <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="new">新着</option>
            <option value="hold">保留</option>
            <option value="applied">反映済み</option>
            <option value="partial">一部反映</option>
            <option value="discarded">破棄</option>
            <option value="all">すべて</option>
            <option value="sure">確実で反映済み</option>
          </select>
        </label>
      </div>
      <p className="muted small">
        反映すると、すぐにサイトの表示に上書きされます。会社が途中で変わったときは、前の会社に「いつまで」、新しい会社に「いつから」を入れてください（例：2019 か 2019-04）。会員がその月に送った指摘が{reward}件採用されると、翌月の有料プランが自動で無料になります。
      </p>
      {err && <p className="account__err">{err}</p>}
      {reports && <p className="admin__count">{status === "all" ? "すべて" : status === "sure" ? "確実で反映済み" : STATUS_LABEL[status]}：{reports.length}件{reports.length >= 200 ? "（新しい順に200件まで）" : ""}</p>}
      {!reports ? (
        !err && <p className="muted">読み込み中…</p>
      ) : reports.length === 0 ? (
        <p className="muted">ありません。</p>
      ) : (
        reports.map((r) => (
          <ReportCard
            key={`${r.id}-${r.status}`}
            r={r}
            onDone={() => {
              setReload((n) => n + 1);
              onChanged?.();
            }}
          />
        ))
      )}
    </section>
  );
}
