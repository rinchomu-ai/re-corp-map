/**
 * 管理ページ「無料の制限」：無料で見られる件数を変える。保存は /api/admin-limits（管理者だけ。値もサーバーで確かめる）
 */
import { useEffect, useState } from "react";
import { supabase } from "../auth/auth";
import { checkLimitSettings, LIMIT_FIELDS, type LimitSettings } from "../plan/limitSettings";

type Form = Record<keyof LimitSettings, string>;
const toForm = (v: LimitSettings) => Object.fromEntries(LIMIT_FIELDS.map((f) => [f.key, v[f.key] === null ? "" : String(v[f.key])])) as Form;

/** 入力欄の文字を設定の形に（空欄は null、数字でないものは NaN のまま検査に回す） */
export const fromForm = (f: Form) => Object.fromEntries(LIMIT_FIELDS.map(({ key }) => [key, f[key].trim() === "" ? null : Number(f[key])]));

async function call(init?: RequestInit): Promise<{ value?: LimitSettings; error?: string }> {
  const token = (await supabase()?.auth.getSession())?.data.session?.access_token;
  if (!token) return { error: "ログインしてください" };
  try {
    const r = await fetch("/api/admin-limits", { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } });
    const d = await r.json();
    return r.ok ? d : { error: d.error ?? "読めませんでした" };
  } catch {
    return { error: "通信に失敗しました" };
  }
}

export function LimitsPanel() {
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    void call().then((r) => (r.value ? setForm(toForm(r.value)) : setMsg({ ok: false, text: r.error ?? "読めませんでした" })));
  }, []);

  const save = async () => {
    if (!form) return;
    const c = checkLimitSettings(fromForm(form));
    if ("error" in c) return setMsg({ ok: false, text: c.error });
    setBusy(true);
    setMsg(null);
    const r = await call({ method: "POST", body: JSON.stringify({ value: c.value }) });
    setBusy(false);
    if (r.value) setForm(toForm(r.value));
    setMsg(r.value ? { ok: true, text: "保存しました。次にサイトを開いた人から効きます" } : { ok: false, text: r.error ?? "保存できませんでした" });
  };

  return (
    <section>
      <h2>無料の制限</h2>
      <p className="muted small">有料プランの会員と管理者には、どの制限もかかりません。</p>
      {form && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <dl className="kv kv--wide">
            {LIMIT_FIELDS.map((f) => (
              <div key={f.key} style={{ display: "contents" }}>
                <dt>
                  <label htmlFor={`limit-${f.key}`}>{f.label}</label>
                </dt>
                <dd>
                  <input
                    id={`limit-${f.key}`}
                    type="text"
                    inputMode="numeric"
                    style={{ width: "7em" }}
                    value={form[f.key]}
                    placeholder={f.key === "filter" ? "制限なし" : ""}
                    onChange={(e) => setForm({ ...form, [f.key]: e.target.value.normalize("NFKC") })}
                  />{" "}
                  {f.unit}
                  {f.empty && <span className="muted small">（{f.empty}）</span>}
                </dd>
              </div>
            ))}
          </dl>
          <button className="btn btn--primary" type="submit" disabled={busy}>
            {busy ? "保存中…" : "保存する"}
          </button>
        </form>
      )}
      {!form && !msg && <p className="muted">読み込み中…</p>}
      {msg && (
        <p className={msg.ok ? "account__ok" : "account__err"} role={msg.ok ? "status" : "alert"}>
          {msg.text}
        </p>
      )}
    </section>
  );
}
