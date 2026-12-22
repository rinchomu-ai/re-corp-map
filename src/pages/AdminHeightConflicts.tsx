/**
 * 管理ページの「高さの矛盾」タブ（2026-12-09）：階数と高さが合わない建物（data/curated/height-conflicts.json → public/data/heights/conflicts.json）。
 * 出どころごとの高さ・階数を見て、「いまのままで正しい」（記録だけ）か「高さ（と階数）を直す」を選ぶ。直すと building_overrides に書き、すぐ表示に出る。
 * 記録は relation_checks（role = "height"、company = "矛盾"）
 */
import { useEffect, useMemo, useState } from "react";
import { supabase } from "../auth/auth";
import { href } from "../router";
import { checkKey, type Check } from "./AdminChecks";
import { MapLink } from "../components/Address";

export interface HeightConflictItem {
  cid: string;
  name: string | null;
  plateau: number | null;
  osmHeight: number | null;
  osmLevels: number | null;
  textHeight: number | null;
  textLevels: number | null;
  wdLevels: number | null;
  basement: number | null;
  lat?: number;
  lng?: number;
  kind: string;
  ratio: number;
  reason: string;
}
export const HEIGHT_ROLE = "height";
export const HEIGHT_COMPANY = "矛盾";

export function pendingConflicts(list: HeightConflictItem[], checks: Pick<Check, "building_key" | "role" | "company">[]): HeightConflictItem[] {
  const done = new Set(checks.filter((c) => c.role === HEIGHT_ROLE).map((c) => checkKey(c.building_key, c.role, c.company)));
  return list.filter((u) => !done.has(checkKey(u.cid, HEIGHT_ROLE, HEIGHT_COMPANY)));
}
/** 階数のうち、いちばんよく出る値（候補の「階数どおりにする」に使う） */
export function suggestedLevels(u: HeightConflictItem): number | null {
  const v = [u.osmLevels, u.textLevels, u.wdLevels].filter((n): n is number => !!n && n <= 100);
  return v.length ? v.sort((a, b) => v.filter((x) => x === b).length - v.filter((x) => x === a).length)[0] : null;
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

function Card({ u, onDone }: { u: HeightConflictItem; onDone: (c: Check) => void }) {
  const lv = suggestedLevels(u);
  const [to, setTo] = useState(lv ? `${Math.round(lv * 3.3 * 10) / 10}/${lv}` : "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const send = async (verdict: Check["verdict"], fixTo?: string) => {
    setBusy(true);
    setErr(null);
    const r = await api("/api/admin-checks", { method: "POST", body: JSON.stringify({ building_key: u.cid, role: HEIGHT_ROLE, company: HEIGHT_COMPANY, source: "height-conflict", estimated: true, verdict, fix: fixTo ? { company: fixTo } : null }) });
    setBusy(false);
    if (!r.ok) return setErr(r.data?.error ?? "送れませんでした");
    onDone({ building_key: u.cid, role: HEIGHT_ROLE, company: HEIGHT_COMPANY, source: "height-conflict", estimated: true, verdict, fixed_to: fixTo ?? null });
  };
  const m = (n: number | null, unit: string) => (n ? `${n}${unit}` : "—");
  return (
    <article className="admin__report">
      <p>
        <strong>{u.name ?? u.cid}</strong>{" "}
        <a href={href.sel(u.cid, u.lng, u.lat)} target="_blank" rel="noreferrer">
          地図で見る
        </a>
        {u.lat != null && u.lng != null && <MapLink lng={u.lng} lat={u.lat} />}
      </p>
      <p className="small">{u.reason}</p>
      <p className="muted small">
        実測（PLATEAU）{m(u.plateau, "m")}／OSM 高さ{m(u.osmHeight, "m")}・階数{m(u.osmLevels, "階")}／資料 高さ{m(u.textHeight, "m")}・階数{m(u.textLevels, "階")}／Wikidata 階数{m(u.wdLevels, "階")}
        {u.basement ? `／地下${u.basement}階` : ""}
      </p>
      <div className="admin__action-row">
        <button className="btn" disabled={busy} onClick={() => send("ok")}>
          ○ いまのままで正しい
        </button>
        <input aria-label="高さm/階数" placeholder="高さ/階数 例 29.7/9" value={to} onChange={(e) => setTo(e.target.value)} />
        <button className="btn btn--primary" disabled={busy || !to.trim()} onClick={() => send("fixed", to.trim())}>
          この高さ・階数に直す
        </button>
      </div>
      {err && <p className="account__err">{err}</p>}
    </article>
  );
}

export function HeightConflictsPanel() {
  const [list, setList] = useState<HeightConflictItem[] | null>(null);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [shown, setShown] = useState(20);
  useEffect(() => {
    void fetch(`${import.meta.env.BASE_URL}data/heights/conflicts.json`)
      .then((r) => (r.ok ? (r.json() as Promise<{ items: HeightConflictItem[] }>) : { items: [] }))
      .then((j) => setList(j.items))
      .catch(() => setList([]));
    void api("/api/admin-checks").then((r) => (r.ok ? setChecks(r.data.checks as Check[]) : setErr(r.data?.error ?? "読み込めませんでした")));
  }, []);
  const pending = useMemo(() => (list && checks ? pendingConflicts(list, checks) : null), [list, checks]);
  return (
    <section aria-label="高さの矛盾">
      <p className="muted small">
        階数と高さが合わない建物（高さ÷階数が2.2m未満か6m超）のうち、自動で直せなかった名前つきのものです。出どころごとの値を見て、○ か「高さ/階数」で直してください（直すとすぐサイトに出ます）。
      </p>
      {err && <p className="account__err">{err}</p>}
      {!pending ? (
        !err && <p className="muted">読み込み中…</p>
      ) : (
        <>
          <p className="admin__count">残り {pending.length}件</p>
          {pending.slice(0, shown).map((u) => (
            <Card key={u.cid} u={u} onDone={(c) => setChecks((x) => [c, ...(x ?? [])])} />
          ))}
          {pending.length > shown && (
            <button className="btn" onClick={() => setShown((n) => n + 20)}>
              さらに20件
            </button>
          )}
        </>
      )}
    </section>
  );
}
