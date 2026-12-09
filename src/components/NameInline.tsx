/**
 * 名前のない建物に、その場で建物名を入れて送る欄（「〇〇が入る建物」と出ている建物用）
 * - 送信は ReportIssue と同じ仕組み（reportSubmit.ts の submitReport → building_reports）
 * - 管理者・許可されたアカウントは保存後すぐ反映し、カードと地図の名前が変わる。ほかの人は指摘として保存され、管理者が確認すると反映される
 */
import { useEffect, useState } from "react";
import { AUTH_CONFIGURED, useAuth } from "../auth/auth";
import { useReloadOverrides } from "../data/overrides";
import { validateReport } from "./ReportIssue";
import { fetchTrust, nameChange, submitReport, validateBuildingName } from "./reportSubmit";

export function NameInline({ cid, currentLabel = null }: { cid: string; currentLabel?: string | null }) {
  const auth = useAuth();
  const reloadOverrides = useReloadOverrides();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [source, setSource] = useState("");
  const [trusted, setTrusted] = useState(false);
  const [state, setState] = useState<"idle" | "sending" | "applied" | "saved">("idle");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !auth.userId) return;
    let alive = true;
    void fetchTrust().then((d) => alive && setTrusted(d.trusted));
    return () => {
      alive = false;
    };
  }, [open, auth.userId]);

  if (!AUTH_CONFIGURED) return null;
  if (state === "applied") return <span className="small name-inline__done">建物名を反映しました。</span>;
  if (state === "saved") return <span className="small name-inline__done">送りました。管理者が確認すると反映されます。</span>;
  if (!open)
    return (
      <button type="button" className="btn btn--small name-inline__open" onClick={() => setOpen(true)}>
        この建物の名前を入れる
      </button>
    );

  const send = async () => {
    const v = validateBuildingName(name) ?? validateReport(nameChange(name, trusted), "");
    if (v) return setErr(v);
    setState("sending");
    setErr(null);
    const res = await submitReport({ buildingId: cid, buildingName: currentLabel, changes: nameChange(name, trusted), source });
    if (!res.ok) {
      setState("idle");
      return setErr(`送信できませんでした（${res.error}）。時間をおいてもう一度お試しください。`);
    }
    if (res.reload) reloadOverrides();
    if (res.sureCount && res.applied >= res.sureCount) setState("applied");
    else {
      setState("saved");
    }
  };

  return (
    <form
      className="name-inline"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <input type="text" value={name} maxLength={200} placeholder="建物の名前" aria-label="この建物の名前" onChange={(e) => setName(e.target.value)} />
      <input type="text" inputMode="url" value={source} maxLength={500} placeholder="出典URL（任意）" aria-label="出典のURL（任意）" onChange={(e) => setSource(e.target.value)} />
      <button type="submit" className="btn btn--primary btn--small" disabled={state === "sending"}>
        {state === "sending" ? "送信中…" : "送信"}
      </button>
      <button type="button" className="btn btn--small" onClick={() => setOpen(false)}>
        やめる
      </button>
      {err && (
        <span className="error small" role="alert">
          {err}
        </span>
      )}
    </form>
  );
}
