/**
 * 管理ページの「確かめる」タブ：確度の低い関係（推定・個別調査・OSM のタグ・ブランド名・法人番号）をランダムに出し、
 * ○（正しい）・×（間違い → 表示から外す）・修正（正しい会社・役割・階に直す）を付ける。
 * 結果は relation_checks に記録し、情報源ごと・役割ごとの正解率を出す（/api/admin-checks）
 */
import { useEffect, useMemo, useState } from "react";
import { supabase } from "../auth/auth";
import { href } from "../router";
import { useHintIndex, useHints } from "../components/Hints";
import { CompanyInput } from "../components/ReportIssue";
import { ROLE_OPTIONS } from "../data/overrides";
import type { HintBuilding } from "../domain/hints";

export interface Check {
  building_key: string;
  role: string;
  company: string;
  source: string | null;
  estimated: boolean;
  verdict: "ok" | "wrong" | "fixed";
  fixed_to?: string | null;
  checked_at?: string;
}
export interface Candidate {
  cid: string;
  building: string;
  role: string;
  role_label: string;
  company: string;
  source: string | null;
  estimated: boolean;
}

export const SOURCE_LABEL: Record<string, string> = {
  official_site: "公式・公的な一覧",
  wikidata: "Wikidata",
  jawiki: "ウィキペディア",
  research: "個別調査",
  osm: "OSM のタグ",
  brand: "ブランド名からの推定",
  houjin: "法人番号",
};
const LOW_SOURCES = ["research", "osm", "brand", "houjin"];
export type CheckFilter = "low" | "estimated" | "research" | "osm_brand" | "all";
const FILTERS: [CheckFilter, string][] = [
  ["low", "確度の低いものすべて"],
  ["estimated", "推定だけ"],
  ["research", "個別調査だけ"],
  ["osm_brand", "OSM・ブランド名"],
  ["all", "すべて（確度の高いものも）"],
];

export const checkKey = (cid: string, role: string, company: string) => `${cid.replace(/^osm:/, "")}|${role}|${company}`;

/** 確かめる候補をランダムに選ぶ（確かめ済みは除く）。rand は 0〜1 を返す関数（テスト用に差し替えられる） */
export function sampleCandidates(byCid: Map<string, HintBuilding>, done: Set<string>, filter: CheckFilter, n: number, rand: () => number = Math.random): Candidate[] {
  const match = (source: string | null, est: boolean) =>
    filter === "all"
      ? true
      : filter === "estimated"
        ? est
        : filter === "research"
          ? source === "research"
          : filter === "osm_brand"
            ? source === "osm" || source === "brand"
            : est || LOW_SOURCES.includes(source ?? "");
  const pool: Candidate[] = [];
  for (const [cid, b] of byCid)
    for (const i of b.items) {
      if (!match(i.source ?? null, !!i.estimated)) continue;
      if (done.has(checkKey(cid, i.role, i.company))) continue;
      pool.push({ cid, building: b.building_label, role: i.role, role_label: i.role_label, company: i.company, source: i.source ?? null, estimated: !!i.estimated });
    }
  // 部分的なシャッフルで n 件だけ取り出す
  const out: Candidate[] = [];
  for (let k = 0; k < Math.min(n, pool.length); k++) {
    const j = k + Math.floor(rand() * (pool.length - k));
    [pool[k], pool[j]] = [pool[j], pool[k]];
    out.push(pool[k]);
  }
  return out;
}

/** 正解率の集計（情報源ごと・役割ごと）。修正したものは「間違い」に数える */
export function accuracy(checks: Check[], by: (c: Check) => string) {
  const m = new Map<string, { n: number; ok: number }>();
  for (const c of checks) {
    const k = by(c);
    const e = m.get(k) ?? { n: 0, ok: 0 };
    e.n++;
    if (c.verdict === "ok") e.ok++;
    m.set(k, e);
  }
  return [...m.entries()].map(([k, v]) => ({ key: k, n: v.n, ok: v.ok, rate: v.n ? v.ok / v.n : 0 })).sort((a, b) => b.n - a.n);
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

const roleText = (role: string) => ROLE_OPTIONS.find(([r]) => r === role)?.[1] ?? (role === "tenant" ? "入居（テナント）" : role);

function CandidateCard({ c, onDone }: { c: Candidate; onDone: (ch: Check) => void }) {
  const detail = useHints(c.cid, true);
  const item = detail?.items.find((i) => i.company === c.company && (i.role === c.role || i.role === "tenant"));
  const [mode, setMode] = useState<"view" | "fix">("view");
  const [to, setTo] = useState(c.company);
  const [role, setRole] = useState(c.role);
  const [floors, setFloors] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const m = c.cid.match(/^(way|relation)\/(\d+)$/);

  async function send(verdict: Check["verdict"]) {
    if (verdict === "wrong" && !window.confirm(`「${c.company}」をこの建物の${c.role_label}から外しますか？すぐにサイトの表示から消えます。`)) return;
    if (verdict === "fixed" && !window.confirm(`「${c.company}」を「${to}」（${roleText(role)}${floors ? `・${floors}` : ""}）に直しますか？すぐにサイトの表示に出ます。`)) return;
    setBusy(true);
    setErr(null);
    const body = { building_key: c.cid, role: c.role, company: c.company, source: c.source, estimated: c.estimated, verdict, fix: verdict === "fixed" ? { company: to, role, floors } : null };
    const r = await api("/api/admin-checks", { method: "POST", body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) return setErr(r.data?.error ?? "失敗しました");
    onDone({ building_key: c.cid, role: c.role, company: c.company, source: c.source, estimated: c.estimated, verdict });
  }

  return (
    <article className="admin__report">
      <div className="admin__member-head">
        <h3 style={{ margin: 0 }}>{m ? <a href={href.national(`${m[1]}/${m[2]}`)}>{c.building || c.cid}</a> : c.building || c.cid}</h3>
        <span className="badge badge--status">
          {SOURCE_LABEL[c.source ?? ""] ?? c.source ?? "不明"}
          {c.estimated ? "・推定" : ""}
        </span>
      </div>
      <p>
        <span className="muted">{c.role_label}：</span>
        <strong>{c.company}</strong>
        {item?.role === "tenant" && <span className="muted small">（入居（テナント）として表示から外し済み）</span>}
      </p>
      {item && (item.flags.length > 0 || item.reference_urls.length > 0) && (
        <div className="muted small">
          {item.flags.slice(0, 2).map((f) => (
            <div key={f}>{f}</div>
          ))}
          {item.reference_urls.slice(0, 3).map((u) => (
            <div key={u}>
              <a href={u} target="_blank" rel="noreferrer noopener">
                {u}
              </a>
            </div>
          ))}
        </div>
      )}
      {mode === "fix" ? (
        <div className="admin__action-row">
          <select value={role} aria-label="正しい役割" onChange={(e) => setRole(e.target.value)}>
            {ROLE_OPTIONS.map(([r, l]) => (
              <option key={r} value={r}>
                {l}
              </option>
            ))}
          </select>
          <CompanyInput value={to} label="正しい会社" onChange={setTo} />
          <input type="text" value={floors} maxLength={60} placeholder="関わる階（任意）" aria-label="関わる階" onChange={(e) => setFloors(e.target.value)} />
          <button className="btn btn--primary" disabled={busy} onClick={() => void send("fixed")}>
            直す
          </button>
          <button className="btn" disabled={busy} onClick={() => setMode("view")}>
            やめる
          </button>
        </div>
      ) : (
        <div className="admin__action-row">
          <button className="btn btn--primary" disabled={busy} onClick={() => void send("ok")}>
            ○ 正しい
          </button>
          <button className="btn btn--danger" disabled={busy} onClick={() => void send("wrong")}>
            × 間違い
          </button>
          <button className="btn" disabled={busy} onClick={() => setMode("fix")}>
            修正
          </button>
        </div>
      )}
      {err && <p className="account__err">{err}</p>}
    </article>
  );
}

export function ChecksPanel() {
  const index = useHintIndex();
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<CheckFilter>("low");
  const [batch, setBatch] = useState<Candidate[]>([]);
  const [handled, setHandled] = useState<Set<string>>(new Set());

  useEffect(() => {
    void api("/api/admin-checks").then((r) => (r.ok ? setChecks(r.data.checks as Check[]) : setErr(r.data?.error ?? "読み込めませんでした")));
  }, []);
  const done = useMemo(() => new Set((checks ?? []).map((c) => checkKey(c.building_key, c.role, c.company))), [checks]);
  const next = () => {
    setHandled(new Set());
    setBatch(sampleCandidates(index.byCid, done, filter, 20));
  };
  // 高い建物の名前の確かめ（role = "name"。未確認の名前タブ）は会社の正解率に入れない
  const companyChecks = useMemo(() => (checks ?? []).filter((c) => c.role !== "name"), [checks]);
  const bySource = useMemo(() => accuracy(companyChecks, (c) => `${SOURCE_LABEL[c.source ?? ""] ?? c.source ?? "不明"}${c.estimated ? "（推定）" : ""}`), [companyChecks]);
  const byRole = useMemo(() => accuracy(companyChecks, (c) => roleText(c.role)), [companyChecks]);
  const total = companyChecks.length;
  const okAll = companyChecks.filter((c) => c.verdict === "ok").length;

  return (
    <section aria-label="確かめる">
      <p className="muted small">
        確度の低い関係をランダムに出します。○ は記録だけ、× と修正はすぐサイトの表示に反映します。修正したものは正解率では「間違い」に数えます。
      </p>
      {err && <p className="account__err">{err}</p>}
      <div className="admin__toolbar">
        <select value={filter} aria-label="出す関係" onChange={(e) => setFilter(e.target.value as CheckFilter)}>
          {FILTERS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <button className="btn btn--primary" disabled={!checks || index.byCid.size === 0} onClick={next}>
          {batch.length ? "次の20件" : "20件出す"}
        </button>
        {index.byCid.size === 0 && <span className="muted small">会社の情報を読み込み中…</span>}
      </div>

      {batch
        .filter((c) => !handled.has(checkKey(c.cid, c.role, c.company)))
        .map((c) => (
          <CandidateCard
            key={checkKey(c.cid, c.role, c.company)}
            c={c}
            onDone={(ch) => {
              setHandled((s) => new Set(s).add(checkKey(c.cid, c.role, c.company)));
              setChecks((x) => [ch, ...(x ?? [])]);
            }}
          />
        ))}
      {batch.length > 0 && batch.every((c) => handled.has(checkKey(c.cid, c.role, c.company))) && <p className="account__ok">この20件は終わりました。「次の20件」で続けられます。</p>}

      <h2>正解率（確かめた{total}件）</h2>
      {total === 0 ? (
        <p className="muted">まだありません。</p>
      ) : (
        <>
          <p>
            全体：<strong>{Math.round((okAll / total) * 100)}%</strong>（{okAll} / {total}件が正しい）
          </p>
          {[
            ["情報源ごと", bySource],
            ["役割ごと", byRole],
          ].map(([title, rows]) => (
            <div key={title as string} className="admin__scroll">
              <table className="admin-table admin-table--left">
                <thead>
                  <tr>
                    <th>{title as string}</th>
                    <th>確かめた件数</th>
                    <th>正しい</th>
                    <th>正解率</th>
                  </tr>
                </thead>
                <tbody>
                  {(rows as ReturnType<typeof accuracy>).map((r) => (
                    <tr key={r.key}>
                      <td>{r.key}</td>
                      <td>{r.n}</td>
                      <td>{r.ok}</td>
                      <td>{Math.round(r.rate * 100)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          <p className="muted small">確かめた件数が少ないうちは、正解率は大きくぶれます。情報源ごとに30件以上を目安にしてください。</p>
        </>
      )}
    </section>
  );
}
