/**
 * 管理ページの「未確認の名前」タブ（2026-12-06）：東京23区の高い建物に Web で調べて付けた名前のうち、
 * 住所と高さの片方だけ一致したもの（public/data/tall/unconfirmed.json）を出し、○（正しい）・×（違う → 名前を外す）・修正（正しい名前に直す）を付ける。
 * 記録は「確かめる」と同じ relation_checks（role = "name"）。× と修正は building_overrides に書き、すぐ表示に出す（/api/admin-checks）
 */
import { useEffect, useMemo, useState } from "react";
import { supabase } from "../auth/auth";
import { href } from "../router";
import { checkKey, type Check } from "./AdminChecks";

export interface UnconfirmedName {
  cid: string;
  name: string;
  lng: number;
  lat: number;
  basis: string;
  sources: string[];
  candidates?: { name: string; note?: string }[];
  where?: string;
}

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

/** まだ確かめていない名前（確かめた記録は role = "name"・company = 名前） */
export function pendingNames(list: UnconfirmedName[], checks: Pick<Check, "building_key" | "role" | "company">[]): UnconfirmedName[] {
  const done = new Set(checks.filter((c) => c.role === "name").map((c) => checkKey(c.building_key, c.role, c.company)));
  return list.filter((u) => !done.has(checkKey(u.cid, "name", u.name)));
}

function NameCard({ u, onDone }: { u: UnconfirmedName; onDone: (c: Check) => void }) {
  const [fixing, setFixing] = useState(false);
  const [to, setTo] = useState(u.name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const send = async (verdict: Check["verdict"]) => {
    if (verdict === "fixed" && (!to.trim() || to.trim() === u.name)) return setErr("正しい名前を入れてください");
    setBusy(true);
    setErr(null);
    const body = { building_key: u.cid, role: "name", company: u.name, source: "tall-research", estimated: true, verdict, fix: verdict === "fixed" ? { company: to.trim() } : null };
    const r = await api("/api/admin-checks", { method: "POST", body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) return setErr(r.data?.error ?? "送れませんでした");
    onDone({ building_key: u.cid, role: "name", company: u.name, source: "tall-research", estimated: true, verdict, fixed_to: verdict === "fixed" ? to.trim() : null });
  };
  const sendTo = async (name: string) => {
    setBusy(true);
    setErr(null);
    const body = { building_key: u.cid, role: "name", company: u.name, source: "tall-research", estimated: true, verdict: "fixed", fix: { company: name } };
    const r = await api("/api/admin-checks", { method: "POST", body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) return setErr(r.data?.error ?? "送れませんでした");
    onDone({ building_key: u.cid, role: "name", company: u.name, source: "tall-research", estimated: true, verdict: "fixed", fixed_to: name });
  };
  return (
    // 地図のカード（.card は画面の下に重ねて出す）ではなく、ほかの管理タブと同じ縦に並ぶ枠にする（2026-12-06：1件ずつしか見えなかった）
    <article className="admin__report">
      <p>
        <strong>{u.name}</strong>{" "}
        <a href={href.sel(u.cid, u.lng, u.lat)} target="_blank" rel="noreferrer">
          地図で見る
        </a>
      </p>
      {u.where && <p className="small">場所：{u.where}</p>}
      {u.candidates && (
        <div>
          <p className="muted small">候補（地図の建物を見て、合うものを選んでください。どれも違えば「決められない」）</p>
          {u.candidates.map((c) => (
            <p key={c.name} className="small">
              <button className="btn btn--primary" disabled={busy} onClick={() => sendTo(c.name)}>
                {c.name}
              </button>{" "}
              <span className="muted">{c.note}</span>
            </p>
          ))}
          <button className="btn" disabled={busy} onClick={() => send("wrong")}>
            決められない
          </button>
        </div>
      )}
      {u.basis && <p className="muted small">根拠：{u.basis}</p>}
      {u.sources.length > 0 && (
        <p className="small">
          {u.sources.slice(0, 3).map((s, i) => (
            <a key={s} href={s} target="_blank" rel="noreferrer" style={{ marginRight: 8 }}>
              出典{i + 1}
            </a>
          ))}
        </p>
      )}
      {fixing && (
        <p>
          <input aria-label="正しい名前" value={to} onChange={(e) => setTo(e.target.value)} />
        </p>
      )}
      {!u.candidates && <div className="admin__action-row">
        <button className="btn" disabled={busy} onClick={() => send("ok")}>
          ○ 正しい
        </button>
        <button className="btn" disabled={busy} onClick={() => send("wrong")}>
          × 違う（名前を外す）
        </button>
        {fixing ? (
          <button className="btn btn--primary" disabled={busy} onClick={() => send("fixed")}>
            この名前に直す
          </button>
        ) : (
          <button className="btn" disabled={busy} onClick={() => setFixing(true)}>
            修正
          </button>
        )}
      </div>}
      {err && <p className="account__err">{err}</p>}
    </article>
  );
}

const VERDICT: Record<string, string> = { ok: "○ 正しい", wrong: "× 違う（名前を外した）", fixed: "修正" };

/** 確かめた名前を1件取り消す（× や修正で外した・直した名前は元に戻る。2026-12-06） */
function DoneRow({ c, onUndone }: { c: Check; onUndone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const undo = async () => {
    setBusy(true);
    setErr(null);
    const r = await api("/api/admin-checks", { method: "DELETE", body: JSON.stringify({ building_key: c.building_key, role: "name", company: c.company }) });
    setBusy(false);
    if (!r.ok) return setErr(r.data?.error ?? "取り消せませんでした");
    onUndone();
  };
  return (
    <li>
      <a href={href.sel(c.building_key)} target="_blank" rel="noreferrer">
        {c.company}
      </a>{" "}
      <span className="muted small">
        {VERDICT[c.verdict] ?? c.verdict}
        {c.verdict === "fixed" && c.fixed_to ? ` → ${c.fixed_to}` : ""}
      </span>{" "}
      <button className="btn" disabled={busy} onClick={undo}>
        取り消す
      </button>
      {err && <span className="account__err"> {err}</span>}
    </li>
  );
}

export function TallNamesPanel() {
  const [list, setList] = useState<UnconfirmedName[] | null>(null);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [shown, setShown] = useState(20);
  useEffect(() => {
    void fetch(`${import.meta.env.BASE_URL}data/tall/unconfirmed.json`)
      .then((r) => (r.ok ? (r.json() as Promise<UnconfirmedName[]>) : []))
      .then(setList)
      .catch(() => setList([]));
    void api("/api/admin-checks").then((r) => (r.ok ? setChecks(r.data.checks as Check[]) : setErr(r.data?.error ?? "読み込めませんでした")));
  }, []);
  const pending = useMemo(() => (list && checks ? pendingNames(list, checks) : null), [list, checks]);
  const [doneShown, setDoneShown] = useState(20);
  const done = useMemo(() => (checks ?? []).filter((c) => c.role === "name"), [checks]);
  const counts = useMemo(() => {
    const n = (checks ?? []).filter((c) => c.role === "name");
    return { ok: n.filter((c) => c.verdict === "ok").length, wrong: n.filter((c) => c.verdict === "wrong").length, fixed: n.filter((c) => c.verdict === "fixed").length };
  }, [checks]);
  return (
    <section aria-label="未確認の名前">
      <p className="muted small">
        東京23区の高い建物に Web で調べて付けた名前のうち、住所と高さの片方だけ一致したもの（未確認）です。○ は記録だけ、× は名前を外し、修正は正しい名前に直します（× と修正はすぐサイトに出ます）。押し間違えたら、下の「確かめた名前」から取り消せます。
      </p>
      {err && <p className="account__err">{err}</p>}
      {!pending ? (
        !err && <p className="muted">読み込み中…</p>
      ) : (
        <>
          <p className="admin__count">
            残り {pending.length}件（確かめた：正しい {counts.ok}・違う {counts.wrong}・修正 {counts.fixed}）
          </p>
          {pending.length === 0 && <p className="muted">ありません。</p>}
          {pending.slice(0, shown).map((u) => (
            <NameCard key={u.cid} u={u} onDone={(c) => setChecks((x) => [c, ...(x ?? [])])} />
          ))}
          {pending.length > shown && (
            <button className="btn" onClick={() => setShown((n) => n + 20)}>
              さらに20件
            </button>
          )}
          {done.length > 0 && (
            <>
              <h3>確かめた名前（新しい順・取り消すと元に戻ります）</h3>
              <ul>
                {done.slice(0, doneShown).map((c) => (
                  <DoneRow key={checkKey(c.building_key, c.role, c.company)} c={c} onUndone={() => setChecks((x) => (x ?? []).filter((y) => checkKey(y.building_key, y.role, y.company) !== checkKey(c.building_key, c.role, c.company)))} />
                ))}
              </ul>
              {done.length > doneShown && (
                <button className="btn" onClick={() => setDoneShown((n) => n + 20)}>
                  さらに20件
                </button>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
