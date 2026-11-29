/**
 * 建物ごとの「誤りを指摘」
 * - その建物に今出している情報（建物名・竣工年・役割ごとの会社）を並べ、直したいものにチェックを入れて「修正前 → 修正後」を書く
 * - 新しい情報（竣工年・会社）も足せる。会社は「この会社は関わっていない」（削除）も選べる
 * - 送り先は Supabase の building_reports 表（kind = "edit"、changes に項目ごとの修正）。管理ページで反映・一部修正・保留・破棄を選ぶ
 * - 送るのは 建物ID・建物名・修正の項目・詳細・出典URL だけ（ログイン中なら利用者ID）。メールアドレス等は送らない
 * - ログインして送った指摘が、その月に5件採用されると翌月の有料プランが無料になる
 */
import { useState } from "react";
import { AUTH_CONFIGURED, supabase, useAuth } from "../auth/auth";
import { ROLE_OPTIONS } from "../data/overrides";
import { useHints } from "./Hints";

/** この数だけ採用されたら翌月無料（functions/api/admin-reports.ts の REWARD_COUNT と同じ） */
export const REWARD_COUNT = 5;

export interface ReportChange {
  field: "name" | "completion_year" | "company";
  role?: string | null;
  role_label?: string | null;
  action: "change" | "add" | "remove";
  before?: string | null;
  after?: string | null;
}

interface Fact {
  id: string;
  label: string;
  field: ReportChange["field"];
  role?: string;
  role_label?: string;
  value: string;
}

export function validateReport(changes: ReportChange[], message: string): string | null {
  if (!changes.length && !message.trim()) return "直したい項目にチェックを入れるか、詳細を書いてください";
  for (const c of changes) if (c.action !== "remove" && !(c.after ?? "").trim()) return "修正後の内容を入れてください";
  if (message.trim().length > 2000) return "詳細は2000字以内で書いてください";
  return null;
}

export function ReportIssue({
  buildingId,
  buildingName,
  cid,
  completionYear = null,
  label = "誤りを指摘",
}: {
  buildingId: string | number;
  buildingName: string | null;
  cid?: string | null;
  completionYear?: string | null;
  /** 開くボタンの文字（対象外の建物では「この建物の情報を送る」） */
  label?: string;
}) {
  const auth = useAuth();
  const hints = useHints(cid);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Record<string, { after: string; remove: boolean }>>({});
  const [adds, setAdds] = useState<{ kind: string; value: string }[]>([]);
  const [message, setMessage] = useState("");
  const [source, setSource] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [err, setErr] = useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  }
  if (!AUTH_CONFIGURED) return <p className="muted">指摘の受付は準備中です。</p>;
  if (state === "sent") return <p className="muted">指摘を受け付けました。ありがとうございます。確認のうえで反映します。</p>;

  // 今出している情報
  const facts: Fact[] = [
    { id: "name", label: "建物名", field: "name", value: buildingName ?? "" },
    { id: "completion_year", label: "竣工年", field: "completion_year", value: completionYear ?? "" },
  ];
  const seen = new Set<string>();
  for (const i of hints?.items ?? []) {
    const id = `company:${i.role}:${i.company}`;
    if (seen.has(id)) continue;
    seen.add(id);
    facts.push({ id, label: i.role_label, field: "company", role: i.role, role_label: i.role_label, value: i.company });
  }

  const changes = (): ReportChange[] => {
    const out: ReportChange[] = [];
    for (const f of facts) {
      const p = picked[f.id];
      if (!p) continue;
      const action = p.remove ? "remove" : f.value ? "change" : "add";
      out.push({ field: f.field, role: f.role ?? null, role_label: f.role_label ?? null, action, before: f.value || null, after: p.remove ? null : p.after.trim() });
    }
    for (const a of adds) {
      if (!a.value.trim()) continue;
      if (a.kind === "completion_year") out.push({ field: "completion_year", action: "add", before: null, after: a.value.trim() });
      else {
        const role = a.kind.replace(/^company:/, "");
        out.push({ field: "company", role, role_label: ROLE_OPTIONS.find(([r]) => r === role)?.[1] ?? role, action: "add", before: null, after: a.value.trim() });
      }
    }
    return out;
  };

  const send = async () => {
    const cs = changes();
    const v = validateReport(cs, message);
    if (v) return setErr(v);
    if (!window.confirm(cs.length ? `${cs.length}項目の内容で送信しますか？` : "この内容で送信しますか？")) return;
    const sb = supabase();
    if (!sb) return;
    setState("sending");
    setErr(null);
    const { error } = await sb.from("building_reports").insert({
      building_id: String(cid ?? buildingId).replace(/^osm:/, "").slice(0, 200),
      building_name: buildingName ? buildingName.slice(0, 200) : null,
      kind: "edit",
      changes: cs,
      message: message.trim() || null,
      source_url: source.trim().slice(0, 500) || null,
    });
    if (error) {
      setState("error");
      setErr("送信できませんでした。時間をおいてもう一度お試しください。");
    } else setState("sent");
  };

  const toggle = (f: Fact) =>
    setPicked((p) => {
      const n = { ...p };
      if (n[f.id]) delete n[f.id];
      else n[f.id] = { after: "", remove: false };
      return n;
    });

  return (
    <form
      className="report"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <p className="muted small">直したい項目にチェックを入れて、正しい内容を書いてください（いくつでも選べます）。</p>
      <ul className="report__facts">
        {facts.map((f) => {
          const p = picked[f.id];
          return (
            <li key={f.id} className={p ? "is-on" : ""}>
              <label className="report__fact">
                <input type="checkbox" checked={!!p} onChange={() => toggle(f)} />
                <span className="report__label">{f.label}</span>
                <span className="report__before">{f.value || "（不明）"}</span>
              </label>
              {p && (
                <div className="report__edit">
                  {!p.remove && (
                    <input
                      type="text"
                      value={p.after}
                      maxLength={200}
                      placeholder={f.field === "completion_year" ? "正しい竣工年（例：2003年）" : "正しい内容"}
                      aria-label={`${f.label}の修正後`}
                      onChange={(e) => setPicked((x) => ({ ...x, [f.id]: { ...x[f.id], after: e.target.value } }))}
                    />
                  )}
                  {f.field === "company" && (
                    <label className="small">
                      <input type="checkbox" checked={p.remove} onChange={(e) => setPicked((x) => ({ ...x, [f.id]: { ...x[f.id], remove: e.target.checked } }))} />{" "}
                      この会社は関わっていない（消す）
                    </label>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {adds.map((a, i) => (
        <div key={i} className="report__add">
          <select value={a.kind} aria-label="追加する情報の種類" onChange={(e) => setAdds((x) => x.map((y, j) => (j === i ? { ...y, kind: e.target.value } : y)))}>
            {!completionYear && <option value="completion_year">竣工年</option>}
            {ROLE_OPTIONS.map(([r, l]) => (
              <option key={r} value={`company:${r}`}>
                {l}（会社）
              </option>
            ))}
          </select>
          <input type="text" value={a.value} maxLength={200} placeholder="内容" aria-label="追加する内容" onChange={(e) => setAdds((x) => x.map((y, j) => (j === i ? { ...y, value: e.target.value } : y)))} />
          <button type="button" className="btn" aria-label="この行を消す" onClick={() => setAdds((x) => x.filter((_, j) => j !== i))}>
            ×
          </button>
        </div>
      ))}
      <button type="button" className="btn" onClick={() => setAdds((x) => [...x, { kind: completionYear ? "company:general_contractor" : "completion_year", value: "" }])}>
        ＋ 新しい情報を足す
      </button>

      <label>
        出典のURL（あれば）
        <input type="url" value={source} maxLength={500} placeholder="https://" onChange={(e) => setSource(e.target.value)} />
      </label>
      <label>
        詳細（任意。個人名・連絡先は書かないでください）
        <textarea value={message} maxLength={2000} rows={2} onChange={(e) => setMessage(e.target.value)} />
      </label>
      <p className="muted small">
        {auth.userId
          ? `ログインして送った指摘が、その月に${REWARD_COUNT}件採用されると、翌月の有料プランが無料になります。`
          : `ログインして送ると、その月に${REWARD_COUNT}件採用されたとき、翌月の有料プランが無料になります。`}
      </p>
      {err && <p className="error">{err}</p>}
      <div className="report__actions">
        <button type="submit" className="btn btn--primary" disabled={state === "sending"}>
          {state === "sending" ? "送信中…" : "送信"}
        </button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>
          やめる
        </button>
      </div>
    </form>
  );
}
