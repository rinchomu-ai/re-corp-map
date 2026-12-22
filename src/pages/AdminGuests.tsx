/**
 * 管理ページ「未会員の閲覧者数」：端末の番号（visitor_id）の重複なしの数。自分の端末（最大5台）は除く
 * 集計は /api/admin-guests（管理者だけ）。SQL 未実行のときは「準備中」と出して壊れない
 */
import { useEffect, useState } from "react";
import { supabase } from "../auth/auth";
import { peekVisitorId } from "../plan/quota";
import { href } from "../router";
import { BuildingKeyLink } from "../components/BuildingKeyLink";

interface RecentView {
  viewed_at: string;
  building_key: string;
  device: string;
}

/** 日時を日本時間で「2026/12/17 09:05」の形に */
export const jstDateTime = (s: string) =>
  new Date(s).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

/** 建物の記録のキーから、地図でその建物を選んだ状態へのリンク（計画中の建物は「計画中の建物」の一覧へ） */
const buildingHref = (key: string) => {
  const k = key.replace(/^osm:/, "");
  const m = k.match(/^(way|relation)\/(\d+)$/);
  if (m) return href.sel(`${m[1]}/${m[2]}`);
  return k.startsWith("planned/") ? href.planned() : null;
};

interface Counts {
  today: number;
  yesterday?: number;
  d7: number;
  d30: number;
  total: number;
  ip_today: number;
  ip_yesterday?: number;
  ip_d7: number;
  ip_d30: number;
  ip_total: number;
}
interface Device {
  visitor_id: string;
  label: string | null;
  created_at: string;
}

async function call(init?: RequestInit): Promise<{ ok: boolean; data: any }> {
  const token = (await supabase()?.auth.getSession())?.data.session?.access_token;
  if (!token) return { ok: false, data: {} };
  try {
    const r = await fetch("/api/admin-guests", { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } });
    return { ok: r.ok, data: await r.json().catch(() => ({})) };
  } catch {
    return { ok: false, data: {} };
  }
}

export function GuestVisitorsPanel() {
  const [state, setState] = useState<"loading" | "ready" | "pending">("loading");
  const [counts, setCounts] = useState<Counts | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [recent, setRecent] = useState<RecentView[]>([]);
  const [recentLimit, setRecentLimit] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [label, setLabel] = useState("");
  const mine = peekVisitorId();

  const load = () =>
    call().then((r) => {
      if (r.ok && r.data.ready) {
        setCounts(r.data.counts);
        setDevices(r.data.devices ?? []);
        setRecent(r.data.recent ?? []);
        setRecentLimit(typeof r.data.recentLimit === "number" ? r.data.recentLimit : null);
        setState("ready");
      } else setState("pending");
    });
  useEffect(() => {
    void load();
  }, []);

  async function act(body: Record<string, unknown>) {
    setMsg(null);
    const r = await call({ method: "POST", body: JSON.stringify(body) });
    if (!r.ok) setMsg(r.data?.error ?? "うまくいきませんでした");
    else {
      setManual("");
      setLabel("");
      await load();
    }
  }

  const tile = (name: string, n: number | undefined, ip: number | undefined) => (
    <div className="admin__tile">
      <div className="admin__label">{name}</div>
      <div className="admin__num">{n === undefined ? "…" : n.toLocaleString()}人</div>
      <div className="admin__sub">接続元の記録 {ip === undefined ? "…" : ip.toLocaleString()}</div>
    </div>
  );
  const known = (id: string) => devices.some((d) => d.visitor_id === id);

  return (
    <section aria-label="未会員の閲覧者数">
      <h2 className="admin__h">未会員の閲覧者数（自分の端末を除く）</h2>
      {state === "loading" ? (
        <p className="muted">読み込み中…</p>
      ) : state === "pending" ? (
        <p className="muted small">準備中です（SQL がまだ実行されていないか、読み込めませんでした）。</p>
      ) : (
        <>
          <div className="admin__tiles">
            {tile("今日", counts?.today, counts?.ip_today)}
            {tile("昨日", counts?.yesterday, counts?.ip_yesterday)}
            {tile("直近7日", counts?.d7, counts?.ip_d7)}
            {tile("直近30日", counts?.d30, counts?.ip_d30)}
            {tile("累計", counts?.total, counts?.ip_total)}
          </div>
          <p className="muted small">
            ログインせずに建物の会社の情報を開いた端末の数です（端末の番号の重複なし。日付は日本時間）。「接続元の記録」はサーバーが付ける参考値で、人数には入れていません。
          </p>
          <h3 className="admin__h">直近に見られた日時（新しい順・{recentLimit ?? recent.length}件まで）</h3>
          {recent.length === 0 ? (
            <p className="muted small">まだありません。</p>
          ) : (
            <table className="admin-table admin-table--left">
              <thead>
                <tr>
                  <th>日時（日本時間）</th>
                  <th>建物</th>
                  <th>端末</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((v, i) => {
                  const link = buildingHref(v.building_key);
                  return (
                    <tr key={`${v.viewed_at}-${v.building_key}-${i}`}>
                      <td>{jstDateTime(v.viewed_at)}</td>
                      <td>
                        <BuildingKeyLink buildingKey={v.building_key} link={link} />
                      </td>
                      <td>
                        <code>{v.device}…</code>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <p className="muted small">ログインせずに会社の情報を開いた記録です（自分の端末は除く）。同じ建物は同じ月の1回目だけ記録されます。</p>
          <h3 className="admin__h">自分の端末（集計から除く・最大5台）</h3>
          {devices.length === 0 && <p className="muted small">まだ登録していません。</p>}
          <ul>
            {devices.map((d) => (
              <li key={d.visitor_id}>
                {d.label || "自分の端末"}（{d.visitor_id.slice(0, 8)}…）{" "}
                <button className="btn" onClick={() => void act({ action: "remove", visitor_id: d.visitor_id })}>
                  解除
                </button>
              </li>
            ))}
          </ul>
          {devices.length < 5 && (
            <>
              <p className="muted small">
                この端末の番号：{mine ? <code>{mine}</code> : "まだありません（この端末でログアウトして一度地図を見ると付きます）"}
              </p>
              <input type="text" placeholder="名前（例: パソコン）" value={label} maxLength={40} onChange={(e) => setLabel(e.target.value)} />{" "}
              <button className="btn" disabled={!mine || known(mine)} onClick={() => void act({ action: "add", visitor_id: mine, label })}>
                この端末を自分の端末として登録
              </button>
              <div>
                <input type="text" placeholder="別の端末の番号を貼り付け" value={manual} onChange={(e) => setManual(e.target.value.trim())} />{" "}
                <button className="btn" disabled={manual.length < 8} onClick={() => void act({ action: "add", visitor_id: manual, label })}>
                  貼った番号を登録
                </button>
              </div>
            </>
          )}
          {msg && (
            <p className="account__err" role="alert">
              {msg}
            </p>
          )}
        </>
      )}
    </section>
  );
}
