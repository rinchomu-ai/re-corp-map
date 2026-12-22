/**
 * 管理ページの「保留」タブ（2026-12-09）：調査（ops/run.mjs review）で保留にして research.json に入れていない関係を、
 * 管理者が決められる形で出す。名前の食い違い・別々の物件が重なった疑い・施工会社が既存と違う・改修工事の可能性。
 * 一覧は public/data/admin/held.json（scripts/ops/held-reviews.mjs で作る）。
 * 採用（○）は building_overrides に会社を足してすぐ表示に出し、却下（×）は記録だけ。記録は relation_checks（role = "hold:<役割>"）
 */
import { useEffect, useMemo, useState } from "react";
import { supabase } from "../auth/auth";
import { href } from "../router";
import { checkKey, type Check } from "./AdminChecks";

export interface HeldRelation {
  role: string;
  company: string;
  source_url: string | null;
  note?: string;
}
export interface HeldRow {
  cid: string;
  name: string;
  kinds: string[];
  reasons: string[];
  where: string;
  lng: number | null;
  lat: number | null;
  levels: number | null;
  height: number | null;
  existing: HeldRelation[];
  proposed: HeldRelation[];
}

const ROLE_JA: Record<string, string> = { developer: "開発・分譲・建築主", owner: "所有", operator: "運営", property_manager: "管理", general_contractor: "施工", designer: "設計" };
export const HOLD_ROLE = (role: string) => `hold:${role}`;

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

/** まだ決めていない提案だけを残す（建物の提案がすべて決まれば建物ごと外す） */
export function pendingHeld(list: HeldRow[], checks: Pick<Check, "building_key" | "role" | "company">[]): HeldRow[] {
  const done = new Set(checks.filter((c) => c.role.startsWith("hold:")).map((c) => checkKey(c.building_key, c.role, c.company)));
  return list
    .map((h) => ({ ...h, proposed: h.proposed.filter((p) => !done.has(checkKey(h.cid, HOLD_ROLE(p.role), p.company))) }))
    .filter((h) => h.proposed.length > 0);
}

function Rel({ r }: { r: HeldRelation }) {
  return (
    <>
      {ROLE_JA[r.role] ?? r.role}：<strong>{r.company}</strong>
      {r.source_url && (
        <>
          {" "}
          <a href={r.source_url} target="_blank" rel="noreferrer">
            出典
          </a>
        </>
      )}
    </>
  );
}

function HeldCard({ h, onDone }: { h: HeldRow; onDone: (c: Check) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const send = async (p: HeldRelation, verdict: "ok" | "wrong") => {
    setBusy(p.company);
    setErr(null);
    const role = HOLD_ROLE(p.role);
    const r = await api("/api/admin-checks", { method: "POST", body: JSON.stringify({ building_key: h.cid, role, company: p.company, source: "research", estimated: true, verdict }) });
    setBusy(null);
    if (!r.ok) return setErr(r.data?.error ?? "送れませんでした");
    onDone({ building_key: h.cid, role, company: p.company, source: "research", estimated: true, verdict, fixed_to: null });
  };
  return (
    <article className="admin__report">
      <p>
        <strong>{h.name || h.cid}</strong>{" "}
        <a href={href.sel(h.cid, h.lng, h.lat)} target="_blank" rel="noreferrer">
          地図で見る
        </a>{" "}
        <span className="muted small">{h.kinds.join("・")}</span>
      </p>
      <p className="small">
        場所：{h.where || "（出典に住所なし。地図で確認）"}
        {h.levels ? `・${h.levels}階` : ""}
        {h.height ? `・高さ約${Math.round(h.height)}m` : ""}
      </p>
      <p className="muted small">保留の理由：{h.reasons.join(" ／ ")}</p>
      <p className="small">
        既存：{h.existing.length ? h.existing.map((r, i) => <span key={i}>{i > 0 && "、"}<Rel r={r} /></span>) : "（なし）"}
      </p>
      {h.proposed.map((p) => (
        <div key={p.role + p.company} className="small" style={{ borderTop: "1px solid #ddd", paddingTop: 6 }}>
          <p>
            新しい情報：<Rel r={p} />
          </p>
          {p.note && <p className="muted small">{p.note}</p>}
          <div className="admin__action-row">
            <button className="btn btn--primary" disabled={busy !== null} onClick={() => send(p, "ok")}>
              採用（この会社を足す）
            </button>
            <button className="btn" disabled={busy !== null} onClick={() => send(p, "wrong")}>
              却下
            </button>
          </div>
        </div>
      ))}
      {err && <p className="account__err">{err}</p>}
    </article>
  );
}

export function HeldPanel() {
  const [list, setList] = useState<HeldRow[] | null>(null);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [kind, setKind] = useState("");
  const [shown, setShown] = useState(20);
  useEffect(() => {
    void fetch(`${import.meta.env.BASE_URL}data/admin/held.json`)
      .then((r) => (r.ok ? (r.json() as Promise<{ rows: HeldRow[] }>) : { rows: [] }))
      .then((j) => setList(j.rows))
      .catch(() => setList([]));
    void api("/api/admin-checks").then((r) => (r.ok ? setChecks(r.data.checks as Check[]) : setErr(r.data?.error ?? "読み込めませんでした")));
  }, []);
  const pending = useMemo(() => (list && checks ? pendingHeld(list, checks) : null), [list, checks]);
  const kinds = useMemo(() => [...new Set((pending ?? []).flatMap((h) => h.kinds))], [pending]);
  const view = useMemo(() => (pending ?? []).filter((h) => !kind || h.kinds.includes(kind)), [pending, kind]);
  const done = (checks ?? []).filter((c) => c.role.startsWith("hold:"));
  return (
    <section aria-label="保留">
      <p className="muted small">
        調査で「保留」にして、まだサイトに入れていない関係です。「地図で見る」で建物を確かめ、採用するとその会社がすぐ表示に出ます。却下は記録だけで、同じものは二度と出ません。
      </p>
      {err && <p className="account__err">{err}</p>}
      {!pending ? (
        !err && <p className="muted">読み込み中…</p>
      ) : (
        <>
          <p className="admin__count">
            残り {pending.length}棟（決めた：採用 {done.filter((c) => c.verdict === "ok").length}・却下 {done.filter((c) => c.verdict === "wrong").length}）
          </p>
          <p>
            <select aria-label="種類" value={kind} onChange={(e) => { setKind(e.target.value); setShown(20); }}>
              <option value="">すべての種類</option>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {k}（{pending.filter((h) => h.kinds.includes(k)).length}）
                </option>
              ))}
            </select>
          </p>
          {view.length === 0 && <p className="muted">ありません。</p>}
          {view.slice(0, shown).map((h) => (
            <HeldCard key={h.cid} h={h} onDone={(c) => setChecks((x) => [c, ...(x ?? [])])} />
          ))}
          {view.length > shown && (
            <button className="btn" onClick={() => setShown((n) => n + 20)}>
              さらに20件
            </button>
          )}
        </>
      )}
    </section>
  );
}
