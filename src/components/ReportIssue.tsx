/**
 * 建物ごとの「誤りを指摘」（対象外の建物では「この建物の情報を送る」）
 * - 押すと画面の手前に重ねて開く（下までスクロールしなくてよいように）
 * - 今出している情報（建物名・竣工年・高さ・階数・役割ごとの会社）を並べ、直したいものにチェックを入れて「修正前 → 修正後」を書く
 * - 会社名は入力すると、登録済みの会社から候補を出す（選べば入る。なければそのまま書けばよい）
 * - 会社には「関わる階」（例：22階以上）を付けられる。竣工年・高さ・階数は数字だけ
 * - 新しい情報（竣工年・高さ・階数・会社）も足せる。会社は「この会社は関わっていない」（削除）も選べる
 * - 送り先は Supabase の building_reports 表（kind = "edit"、changes に項目ごとの修正）。管理ページで反映・一部修正・保留・破棄を選ぶ
 * - 送るのは 建物ID・建物名・修正の項目・詳細・出典URL・端末の番号 だけ（ログイン中なら利用者ID）。メールアドレス等は送らない
 * - ログインして送った指摘が、その月に5件採用されると翌月の有料プランが無料になる
 */
import { useMemo, useState } from "react";
import { AUTH_CONFIGURED, supabase, useAuth } from "../auth/auth";
import { formatCompletion, ROLE_OPTIONS } from "../data/overrides";
import { visitorId } from "../plan/quota";
import { companyKey, rankCompanies, useHintIndex, useHints } from "./Hints";

/** この数だけ採用されたら翌月無料（functions/api/admin-reports.ts の REWARD_COUNT と同じ） */
export const REWARD_COUNT = 5;

type Field = "name" | "completion_year" | "height" | "levels" | "company";
export interface ReportChange {
  field: Field;
  role?: string | null;
  role_label?: string | null;
  action: "change" | "add" | "remove";
  before?: string | null;
  after?: string | null;
  /** 会社が関わる階（例：22階以上） */
  floors?: string | null;
}

interface Fact {
  id: string;
  label: string;
  field: Field;
  role?: string;
  role_label?: string;
  value: string;
}

const NUMERIC: Field[] = ["completion_year", "height", "levels"];
const UNIT: Partial<Record<Field, string>> = { completion_year: "年", height: "m", levels: "階" };
const onlyDigits = (s: string) => s.normalize("NFKC").replace(/[^0-9]/g, "");

export function validateReport(changes: ReportChange[], message: string): string | null {
  if (!changes.length && !message.trim()) return "直したい項目にチェックを入れるか、詳細を書いてください";
  for (const c of changes) {
    if (c.action === "remove") continue;
    const v = (c.after ?? "").trim();
    if (!v) return "修正後の内容を入れてください";
    if (c.field === "completion_year") {
      const m = v.match(/^(\d{4})(?:-(\d{1,2}))?$/);
      if (!m || Number(m[1]) < 1800 || Number(m[1]) > 2100) return "竣工年は西暦の4けた（例：2017）で入れてください";
      if (m[2] && (Number(m[2]) < 1 || Number(m[2]) > 12)) return "竣工の月は1〜12で選んでください";
    } else if (NUMERIC.includes(c.field) && !/^\d+$/.test(v)) return "高さ・階数は数字だけで入れてください";
  }
  if (message.trim().length > 2000) return "詳細は2000字以内で書いてください";
  return null;
}

/** ひらがなをカタカナに（候補を探すとき、書き方の違いを少しでも吸収するため） */
const toKatakana = (s: string) => s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
const searchKey = (s: string) => toKatakana(companyKey(s));

/** 会社名の入力欄（登録済みの会社から候補を出す） */
export function CompanyInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const index = useHintIndex();
  const [focus, setFocus] = useState(false);
  const names = useMemo(() => [...new Set([...index.companies.values()].map((c) => c.name))], [index]);
  const q = searchKey(value);
  const hits = useMemo(() => {
    if (q.length < 1) return [];
    const starts: string[] = [];
    const has: string[] = [];
    for (const n of names) {
      const k = searchKey(n);
      if (k.startsWith(q)) starts.push(n);
      else if (has.length < 8 && k.includes(q)) has.push(n);
      if (starts.length >= 8) break;
    }
    return [...starts, ...has].slice(0, 8);
  }, [q, names]);
  return (
    <span className="report__company">
      <input
        type="text"
        value={value}
        maxLength={200}
        placeholder="会社名（入力すると候補が出ます）"
        aria-label={label}
        autoComplete="off"
        onFocus={() => setFocus(true)}
        onBlur={() => setTimeout(() => setFocus(false), 150)}
        onChange={(e) => onChange(e.target.value)}
      />
      {focus && hits.length > 0 && !(hits.length === 1 && hits[0] === value) && (
        <ul className="report__suggest" role="listbox">
          {hits.map((h) => (
            <li key={h}>
              <button type="button" role="option" aria-selected={false} onMouseDown={(e) => e.preventDefault()} onClick={() => onChange(h)}>
                {h}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

/** 竣工年の入力欄：年（数字4けた）＋月（任意）。値は "2017" または "2017-04" */
function YearMonthInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [y, mo] = value.split("-");
  const set = (yy: string, mm: string) => onChange(mm ? `${yy}-${mm.padStart(2, "0")}` : yy);
  return (
    <span className="report__num">
      <input type="text" inputMode="numeric" pattern="[0-9]*" value={y ?? ""} maxLength={4} placeholder="例：2017" aria-label={`${label}（年）`} onChange={(e) => set(onlyDigits(e.target.value), mo ?? "")} />
      <span className="muted">年</span>
      <select value={mo ? String(Number(mo)) : ""} aria-label={`${label}（月・任意）`} onChange={(e) => set(y ?? "", e.target.value)}>
        <option value="">月（任意）</option>
        {Array.from({ length: 12 }, (_, i) => (
          <option key={i + 1} value={String(i + 1)}>
            {i + 1}月
          </option>
        ))}
      </select>
    </span>
  );
}

/** 数字だけの入力欄 */
function NumberInput({ value, onChange, field, label }: { value: string; onChange: (v: string) => void; field: Field; label: string }) {
  return (
    <span className="report__num">
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        value={value}
        maxLength={4}
        placeholder={field === "completion_year" ? "例：2017" : field === "height" ? "例：120" : "例：25"}
        aria-label={label}
        onChange={(e) => onChange(onlyDigits(e.target.value))}
      />
      <span className="muted">{UNIT[field]}</span>
    </span>
  );
}

export function ReportIssue({
  buildingId,
  buildingName,
  cid,
  completionYear = null,
  height = null,
  levels = null,
  label = "誤りを指摘",
}: {
  buildingId: string | number;
  buildingName: string | null;
  cid?: string | null;
  completionYear?: string | null;
  height?: string | null;
  levels?: string | null;
  /** 開くボタンの文字（対象外の建物では「この建物の情報を送る」） */
  label?: string;
}) {
  const auth = useAuth();
  const hints = useHints(cid);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Record<string, { after: string; remove: boolean; floors: string }>>({});
  const [adds, setAdds] = useState<{ kind: string; value: string; floors: string }[]>([]);
  const [message, setMessage] = useState("");
  const [source, setSource] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [err, setErr] = useState<string | null>(null);

  const facts: Fact[] = useMemo(() => {
    const fs: Fact[] = [
      { id: "name", label: "建物名", field: "name", value: buildingName ?? "" },
      { id: "completion_year", label: "竣工年", field: "completion_year", value: completionYear ?? "" },
      { id: "height", label: "高さ", field: "height", value: height && Number.isFinite(Number(height)) ? String(Math.round(Number(height))) : "" },
      { id: "levels", label: "階数", field: "levels", value: levels ?? "" },
    ];
    const items = hints?.items ?? [];
    for (const [role, roleLabel] of ROLE_OPTIONS) {
      const its = items.filter((i) => i.role === role);
      for (const company of rankCompanies(its)) fs.push({ id: `company:${role}:${company}`, label: its[0]?.role_label || roleLabel, field: "company", role, role_label: roleLabel, value: company });
    }
    return fs;
  }, [buildingName, completionYear, height, levels, hints]);

  if (!AUTH_CONFIGURED)
    return (
      <button type="button" className="btn" disabled title="指摘の受付は準備中です">
        {label}
      </button>
    );

  const changes = (): ReportChange[] => {
    const out: ReportChange[] = [];
    for (const f of facts) {
      const p = picked[f.id];
      if (!p) continue;
      const action = p.remove ? "remove" : f.value ? "change" : "add";
      out.push({
        field: f.field,
        role: f.role ?? null,
        role_label: f.role_label ?? null,
        action,
        before: f.value || null,
        after: p.remove ? null : p.after.trim(),
        floors: f.field === "company" && !p.remove ? p.floors.trim() || null : null,
      });
    }
    for (const a of adds) {
      if (!a.value.trim()) continue;
      if (a.kind.startsWith("company:")) {
        const role = a.kind.replace(/^company:/, "");
        out.push({ field: "company", role, role_label: ROLE_OPTIONS.find(([r]) => r === role)?.[1] ?? role, action: "add", before: null, after: a.value.trim(), floors: a.floors.trim() || null });
      } else out.push({ field: a.kind as Field, action: "add", before: null, after: a.value.trim() });
    }
    return out;
  };

  const close = () => {
    setOpen(false);
    setErr(null);
    if (state === "sent") {
      setState("idle");
      setPicked({});
      setAdds([]);
      setMessage("");
      setSource("");
    }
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
    const row = {
      building_id: String(cid ?? buildingId).replace(/^osm:/, "").slice(0, 200),
      building_name: buildingName ? buildingName.slice(0, 200) : null,
      kind: "edit",
      changes: cs,
      message: message.trim() || null,
      source_url: source.trim().slice(0, 500) || null,
      visitor_id: visitorId() || null,
    };
    let { error } = await sb.from("building_reports").insert(row);
    // ログインの期限切れで断られたときは、ログインを更新してもう一度だけ送る
    if (error && /jwt|token|expired/i.test(error.message)) {
      await sb.auth.refreshSession().catch(() => undefined);
      ({ error } = await sb.from("building_reports").insert(row));
    }
    if (error) {
      setState("error");
      setErr(`送信できませんでした（${error.message}）。時間をおいてもう一度お試しください。`);
    } else setState("sent");
  };

  const toggle = (f: Fact) =>
    setPicked((p) => {
      const n = { ...p };
      if (n[f.id]) delete n[f.id];
      else n[f.id] = { after: "", remove: false, floors: "" };
      return n;
    });
  const setPick = (id: string, patch: Partial<{ after: string; remove: boolean; floors: string }>) => setPicked((x) => ({ ...x, [id]: { ...x[id], ...patch } }));

  const addKinds: [string, string][] = [
    ...(!completionYear ? ([["completion_year", "竣工年"]] as [string, string][]) : []),
    ...(!height ? ([["height", "高さ（m）"]] as [string, string][]) : []),
    ...(!levels ? ([["levels", "階数"]] as [string, string][]) : []),
    ...ROLE_OPTIONS.map(([r, l]) => [`company:${r}`, `${l}（会社）`] as [string, string]),
  ];

  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && (
        <div className="report-sheet" role="dialog" aria-modal="true" aria-label={label} onClick={(e) => e.target === e.currentTarget && close()}>
          <form
            className="report report-sheet__panel"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <header className="report-sheet__head">
              <div>
                <strong>{label}</strong>
                <div className="muted small">{buildingName ?? "名称未登録の建物"}</div>
              </div>
              <button type="button" className="card__close" aria-label="閉じる" onClick={close}>
                ×
              </button>
            </header>
            {state === "sent" ? (
              <div className="report-sheet__body">
                <p>指摘を受け付けました。ありがとうございます。確認のうえで反映します。</p>
                <button type="button" className="btn btn--primary" onClick={close}>
                  閉じる
                </button>
              </div>
            ) : (
              <>
                <div className="report-sheet__body">
                  {err && (
                    <p className="error" role="alert">
                      {err}
                    </p>
                  )}
                  <p className="muted small">直したい項目にチェックを入れて、正しい内容を書いてください（いくつでも選べます）。</p>
                  <ul className="report__facts">
                    {facts.map((f) => {
                      const p = picked[f.id];
                      return (
                        <li key={f.id} className={p ? "is-on" : ""}>
                          <label className="report__fact">
                            <input type="checkbox" checked={!!p} onChange={() => toggle(f)} />
                            <span className="report__label">{f.label}</span>
                            <span className="report__before">
                              {f.value ? (f.field === "completion_year" ? formatCompletion(f.value) : `${f.value}${f.field === "company" || f.field === "name" ? "" : UNIT[f.field]}`) : "（不明）"}
                            </span>
                          </label>
                          {p && (
                            <div className="report__edit">
                              {!p.remove &&
                                (f.field === "company" ? (
                                  <>
                                    <CompanyInput value={p.after} label={`${f.label}の修正後`} onChange={(v) => setPick(f.id, { after: v })} />
                                    <input type="text" value={p.floors} maxLength={60} placeholder="関わる階（任意。例：1〜3階）" aria-label="関わる階" onChange={(e) => setPick(f.id, { floors: e.target.value })} />
                                  </>
                                ) : f.field === "completion_year" ? (
                                  <YearMonthInput value={p.after} label={`${f.label}の修正後`} onChange={(v) => setPick(f.id, { after: v })} />
                                ) : NUMERIC.includes(f.field) ? (
                                  <NumberInput value={p.after} field={f.field} label={`${f.label}の修正後`} onChange={(v) => setPick(f.id, { after: v })} />
                                ) : (
                                  <input type="text" value={p.after} maxLength={200} placeholder="正しい内容" aria-label={`${f.label}の修正後`} onChange={(e) => setPick(f.id, { after: e.target.value })} />
                                ))}
                              {f.field === "company" && (
                                <label className="small">
                                  <input type="checkbox" checked={p.remove} onChange={(e) => setPick(f.id, { remove: e.target.checked })} /> この会社は関わっていない（消す）
                                </label>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>

                  {adds.map((a, i) => {
                    const setAdd = (patch: Partial<{ kind: string; value: string; floors: string }>) => setAdds((x) => x.map((y, j) => (j === i ? { ...y, ...patch } : y)));
                    const numeric = NUMERIC.includes(a.kind as Field);
                    return (
                      <div key={i} className="report__add">
                        <select value={a.kind} aria-label="追加する情報の種類" onChange={(e) => setAdd({ kind: e.target.value, value: "" })}>
                          {addKinds.map(([k, l]) => (
                            <option key={k} value={k}>
                              {l}
                            </option>
                          ))}
                        </select>
                        {a.kind === "completion_year" ? (
                          <YearMonthInput value={a.value} label="竣工年" onChange={(v) => setAdd({ value: v })} />
                        ) : numeric ? (
                          <NumberInput value={a.value} field={a.kind as Field} label="追加する内容" onChange={(v) => setAdd({ value: v })} />
                        ) : (
                          <>
                            <CompanyInput value={a.value} label="追加する会社" onChange={(v) => setAdd({ value: v })} />
                            <input type="text" value={a.floors} maxLength={60} placeholder="関わる階（任意）" aria-label="関わる階" onChange={(e) => setAdd({ floors: e.target.value })} />
                          </>
                        )}
                        <button type="button" className="btn" aria-label="この行を消す" onClick={() => setAdds((x) => x.filter((_, j) => j !== i))}>
                          ×
                        </button>
                      </div>
                    );
                  })}
                  <button type="button" className="btn" onClick={() => setAdds((x) => [...x, { kind: addKinds[0][0], value: "", floors: "" }])}>
                    ＋ 新しい情報を足す
                  </button>

                  <label>
                    出典のURL（あれば）
                    <input type="text" inputMode="url" value={source} maxLength={500} placeholder="https://" onChange={(e) => setSource(e.target.value)} />
                  </label>
                  <label>
                    詳細（任意。個人名・連絡先は書かないでください）
                    <textarea value={message} maxLength={2000} rows={2} onChange={(e) => setMessage(e.target.value)} />
                  </label>
                  <p className="muted small">
                    {auth.paid
                      ? "いつもご利用ありがとうございます。指摘はサイトの情報を直すのに使います。"
                      : auth.userId
                        ? `指摘が採用されると、1件ごとにその月に見られる件数が20件増えます。その月に${REWARD_COUNT}件採用されると、翌月の有料プランが無料になります。`
                        : `ログインして送ると、採用1件ごとにその月に見られる件数が20件増えます（${REWARD_COUNT}件で翌月の有料プランが無料）。`}
                  </p>
                </div>
                <footer className="report-sheet__foot">
                  {err && <span className="error small">{err}</span>}
                  <button type="submit" className="btn btn--primary" disabled={state === "sending"}>
                    {state === "sending" ? "送信中…" : "送信"}
                  </button>
                  <button type="button" className="btn" onClick={close}>
                    やめる
                  </button>
                </footer>
              </>
            )}
          </form>
        </div>
      )}
    </>
  );
}
