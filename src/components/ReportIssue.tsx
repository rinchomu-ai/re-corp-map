/**
 * 建物ごとの「誤りを指摘」
 * - 確度が高くない情報（未確認の関係・推定した建物名）も表示しているので、誤りは利用者に指摘してもらう
 * - 送り先は Supabase の building_reports 表（supabase/building_reports.sql）。未設定なら「準備中」と出し、送信しない
 * - 送るのは 建物ID・建物名・種類・本文 だけ（ログイン中なら利用者ID）。メールアドレス等は送らない
 */
import { useState } from "react";
import { AUTH_CONFIGURED, supabase } from "../auth/auth";

export const REPORT_KINDS = [
  ["name", "建物名がちがう"],
  ["relation", "関係企業（施工・所有・運営など）がちがう"],
  ["location", "場所・建物の形がちがう"],
  ["other", "その他"],
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number][0];

export function validateReport(message: string): string | null {
  const m = message.trim();
  if (!m) return "内容を書いてください";
  if (m.length > 2000) return "2000字以内で書いてください";
  return null;
}

export function ReportIssue({ buildingId, buildingName }: { buildingId: string; buildingName: string | null }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ReportKind>("relation");
  const [message, setMessage] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [err, setErr] = useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        誤りを指摘
      </button>
    );
  }
  if (!AUTH_CONFIGURED) {
    return <p className="muted">指摘の受付は準備中です。</p>;
  }
  if (state === "sent") {
    return <p className="muted">指摘を受け付けました。ありがとうございます。</p>;
  }
  const send = async () => {
    const v = validateReport(message);
    if (v) return setErr(v);
    const sb = supabase();
    if (!sb) return;
    setState("sending");
    setErr(null);
    const { error } = await sb.from("building_reports").insert({
      building_id: buildingId.slice(0, 200),
      building_name: buildingName ? buildingName.slice(0, 200) : null,
      kind,
      message: message.trim(),
    });
    if (error) {
      setState("error");
      setErr("送信できませんでした。時間をおいてもう一度お試しください。");
    } else setState("sent");
  };
  return (
    <form
      className="report"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <label>
        種類
        <select value={kind} onChange={(e) => setKind(e.target.value as ReportKind)}>
          {REPORT_KINDS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label>
        内容（正しい情報や出典があれば書いてください。個人名・連絡先は書かないでください）
        <textarea value={message} maxLength={2000} rows={4} onChange={(e) => setMessage(e.target.value)} />
      </label>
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
