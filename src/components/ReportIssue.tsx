/**
 * 建物ごとの「誤りを指摘」（対象外の建物では「この建物の情報を送る」）
 * - 押すと画面の手前に重ねて開く（下までスクロールしなくてよいように）
 * - 今出している情報（建物名・竣工年・高さ・階数・役割ごとの会社）を並べ、直したいものにチェックを入れて「修正前 → 修正後」を書く
 * - 会社名は入力すると、登録済みの会社から候補を出す（選べば入る。なければそのまま書けばよい）
 * - 会社には「関わる階」（例：22階以上）を付けられる。竣工年・高さ・階数は数字だけ
 * - 会社には「期間（任意）」も付けられる（○年から・○年まで）。会社が変わったときは、前の会社に「いつまで」、新しい会社に「いつから」を入れる
 * - 新しい情報（竣工年・高さ・階数・会社）も足せる。会社は「この会社は関わっていない」（削除）も選べる
 * - 送り先は Supabase の building_reports 表（kind = "edit"、changes に項目ごとの修正）。管理ページで反映・一部修正・保留・破棄を選ぶ
 * - 送るのは 建物ID・建物名・修正の項目・詳細・出典URL・端末の番号 だけ（ログイン中なら利用者ID）。メールアドレス等は送らない
 * - ログインして送った指摘が、その月に5件採用されると翌月の有料プランが無料になる
 * - 管理者には項目ごとに「確実（確認なしですぐ反映）」のチェックを出す（2026-12-02 ユーザー指示）。チェックした項目がある指摘は
 *   /api/admin-reports（action: "submit"）で送り、確実の項目は送信と同時にサイトの表示に反映する。残りの項目は今までどおり管理ページで見る
 */
import { useEffect, useMemo, useState } from "react";
import { AUTH_CONFIGURED, supabase, useAuth } from "../auth/auth";
import { formatCompletion, ROLE_OPTIONS, useReloadOverrides } from "../data/overrides";
import { normalizePeriod, periodOrderOk } from "../domain/period";
import { visitorId } from "../plan/quota";
import { companyKey, rankCompanyEntries, useHintIndex, useHints } from "./Hints";

/** この数だけ採用されたら翌月無料（functions/api/admin-reports.ts の REWARD_COUNT と同じ） */
export const REWARD_COUNT = 5;

type Field = "name" | "completion_year" | "height" | "levels" | "basement" | "company";
export interface ReportChange {
  field: Field;
  role?: string | null;
  role_label?: string | null;
  action: "change" | "add" | "remove";
  before?: string | null;
  after?: string | null;
  /** 会社が関わる階（例：22階以上） */
  floors?: string | null;
  /** 会社が関わっていた期間（"2019" か "2019-04"）。任意 */
  valid_from?: string | null;
  valid_to?: string | null;
  /** 管理者・許可されたアカウントが「確実（確認なしですぐ反映）」にした項目 */
  sure?: boolean;
  /** ふつうの利用者が「自信あり」にした項目（すぐには反映しない。管理ページで先に並ぶ。2026-12-03） */
  confident?: boolean;
}

interface Fact {
  id: string;
  label: string;
  field: Field;
  role?: string;
  role_label?: string;
  value: string;
  /** 今出している期間の表示（会社だけ） */
  period?: string;
}

const NUMERIC: Field[] = ["completion_year", "height", "levels", "basement"];
// 地下の階数（2026-12-06 ユーザー指示「地下何階まであるかも階数のところに出す。指摘も送れるように」）
const UNIT: Partial<Record<Field, string>> = { completion_year: "年", height: "m", levels: "階", basement: "階" };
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
    if (c.field === "company") {
      if ((c.valid_from && !normalizePeriod(c.valid_from)) || (c.valid_to && !normalizePeriod(c.valid_to))) return "期間は西暦の4けた（例：2019）で入れてください";
      if (!periodOrderOk(c.valid_from, c.valid_to)) return "期間の「いつから」が「いつまで」より後になっています";
    }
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

/** 竣工年・期間の入力欄：年（数字4けた）＋月（任意）。値は "2017" または "2017-04" */
function YearMonthInput({ value, onChange, label, placeholder = "例：2017" }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string }) {
  const [y, mo] = value.split("-");
  const set = (yy: string, mm: string) => onChange(mm ? `${yy}-${mm.padStart(2, "0")}` : yy);
  return (
    <span className="report__num">
      <input type="text" inputMode="numeric" pattern="[0-9]*" value={y ?? ""} maxLength={4} placeholder={placeholder} aria-label={`${label}（年）`} onChange={(e) => set(onlyDigits(e.target.value), mo ?? "")} />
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

/** 会社が関わっていた期間（任意）：いつから〜いつまで。片方だけでもよい */
function PeriodInput({ from, to, onChange }: { from: string; to: string; onChange: (patch: { from?: string; to?: string }) => void }) {
  return (
    <span className="report__period">
      <span className="muted">期間（任意）</span>
      <YearMonthInput value={from} label="いつから" placeholder="いつから" onChange={(v) => onChange({ from: v })} />
      <span className="muted">から</span>
      <YearMonthInput value={to} label="いつまで" placeholder="いつまで" onChange={(v) => onChange({ to: v })} />
      <span className="muted">まで</span>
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
        placeholder={field === "completion_year" ? "例：2017" : field === "height" ? "例：120" : field === "basement" ? "例：2" : "例：25"}
        aria-label={label}
        onChange={(e) => onChange(onlyDigits(e.target.value))}
      />
      <span className="muted">{UNIT[field]}</span>
    </span>
  );
}

interface Pick {
  after: string;
  remove: boolean;
  floors: string;
  /** 期間（"2019" か "2019-04"。空なら付けない） */
  from: string;
  to: string;
  /** 確実（管理者だけ。確認なしですぐ反映） */
  sure?: boolean;
}
interface Add {
  kind: string;
  value: string;
  floors: string;
  from: string;
  to: string;
  sure?: boolean;
}

/**
 * 項目ごとのチェック（2026-12-03 ユーザー指示）：管理者と管理者が許可したアカウントは「確実（確認なしですぐ反映）」、
 * ほかの人は「自信あり」（すぐには反映せず、管理ページで先に確認される印だけ）
 */
function SureCheck({ checked, onChange, trusted, checking = false }: { checked: boolean; onChange: (v: boolean) => void; trusted: boolean; checking?: boolean }) {
  // ログインしている人は、確実で送れるかをサーバーに聞いている間は選べない（聞き終わる前に選ぶと「自信あり」で送られてしまうため。2026-12-03 ユーザー指摘「確定で指摘を送っても反映されない」）
  return (
    <label className="small report__sure">
      <input type="checkbox" checked={checked} disabled={checking} onChange={(e) => onChange(e.target.checked)} /> {checking ? "確実で送れるか確認中…" : trusted ? "確実（確認なしですぐ反映）" : "自信あり（優先して確認されます）"}
    </label>
  );
}

export function ReportIssue({
  buildingId,
  buildingName,
  cid,
  completionYear = null,
  height = null,
  levels = null,
  basement = null,
  label = "誤りを指摘",
}: {
  buildingId: string | number;
  buildingName: string | null;
  cid?: string | null;
  completionYear?: string | null;
  height?: string | null;
  levels?: string | null;
  /** 地下の階数（わかっていれば） */
  basement?: string | null;
  /** 開くボタンの文字（対象外の建物では「この建物の情報を送る」） */
  label?: string;
}) {
  const auth = useAuth();
  const reloadOverrides = useReloadOverrides();
  const hints = useHints(cid);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Record<string, Pick>>({});
  const [adds, setAdds] = useState<Add[]>([]);
  const [message, setMessage] = useState("");
  const [source, setSource] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [err, setErr] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  /** 管理者アカウント（「確実」を最初からオンにする。2026-12-03 ユーザー指示） */
  const [isOwner, setIsOwner] = useState(false);
  const [appliedNow, setAppliedNow] = useState(0);
  /** 確実で送れるかをサーバーに聞いている間 */
  const [checkingTrust, setCheckingTrust] = useState(false);

  // 管理者かどうか（開いたときに一度だけサーバーに聞く。画面側では判定しない）
  useEffect(() => {
    if (!open || !auth.userId) return;
    let alive = true;
    setCheckingTrust(true);
    void (async () => {
      const sb = supabase();
      let token = (await sb?.auth.getSession())?.data.session?.access_token;
      // 管理者か、管理者が許可したアカウントか（サーバーが判定する）
      let r = token ? await fetch("/api/reporter", { headers: { authorization: `Bearer ${token}` } }).catch(() => null) : null;
      let d = r?.ok ? await r.json().catch(() => null) : null;
      // ログインの期限が切れていると「確実」が出ないので、更新してもう一度だけ聞く
      if (!d?.trusted && sb) {
        token = (await sb.auth.refreshSession().catch(() => null))?.data.session?.access_token ?? token;
        if (token) {
          r = await fetch("/api/reporter", { headers: { authorization: `Bearer ${token}` } }).catch(() => null);
          d = r?.ok ? await r.json().catch(() => null) : d;
        }
      }
      if (alive) {
        setIsAdmin(!!d?.trusted);
        setIsOwner(!!d?.admin);
        // 管理者は「確実」を最初からオン：聞き終わる前に選んだ項目もオンにする
        if (d?.admin) {
          setPicked((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { ...v, sure: true }])));
          setAdds((x) => x.map((a) => ({ ...a, sure: true })));
        }
        setCheckingTrust(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [open, auth.userId]);

  const facts: Fact[] = useMemo(() => {
    const fs: Fact[] = [
      { id: "name", label: "建物名", field: "name", value: buildingName ?? "" },
      { id: "completion_year", label: "竣工年", field: "completion_year", value: completionYear ?? "" },
      { id: "height", label: "高さ", field: "height", value: height && Number.isFinite(Number(height)) ? String(Math.round(Number(height))) : "" },
      { id: "levels", label: "階数（地上）", field: "levels", value: levels ?? "" },
      { id: "basement", label: "地下の階数", field: "basement", value: basement ?? "" },
    ];
    const items = hints?.items ?? [];
    for (const [role, roleLabel] of ROLE_OPTIONS) {
      const its = items.filter((i) => i.role === role);
      for (const e of rankCompanyEntries(its)) fs.push({ id: `company:${role}:${e.name}`, label: its[0]?.role_label || roleLabel, field: "company", role, role_label: roleLabel, value: e.name, period: e.period });
    }
    return fs;
  }, [buildingName, completionYear, height, levels, basement, hints]);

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
      const company = f.field === "company" && !p.remove;
      // 会社名はそのままで期間だけ足すときは、今の会社名を修正後にする
      const after = p.remove ? null : p.after.trim() || (company && (p.from || p.to) ? f.value : "");
      out.push({
        field: f.field,
        role: f.role ?? null,
        role_label: f.role_label ?? null,
        action,
        before: f.value || null,
        after,
        floors: company ? p.floors.trim() || null : null,
        ...(company && (p.from || p.to) ? { valid_from: p.from || null, valid_to: p.to || null } : {}),
        ...(p.sure ? (isAdmin ? { sure: true } : { confident: true }) : {}),
      });
    }
    for (const a of adds) {
      if (!a.value.trim()) continue;
      if (a.kind.startsWith("company:")) {
        const role = a.kind.replace(/^company:/, "");
        out.push({
          field: "company",
          role,
          role_label: ROLE_OPTIONS.find(([r]) => r === role)?.[1] ?? role,
          action: "add",
          before: null,
          after: a.value.trim(),
          floors: a.floors.trim() || null,
          ...(a.from || a.to ? { valid_from: a.from || null, valid_to: a.to || null } : {}),
          ...(a.sure ? (isAdmin ? { sure: true } : { confident: true }) : {}),
        });
      } else out.push({ field: a.kind as Field, action: "add", before: null, after: a.value.trim(), ...(a.sure ? (isAdmin ? { sure: true } : { confident: true }) : {}) });
    }
    return out;
  };

  const close = () => {
    setOpen(false);
    setErr(null);
    if (state === "sent") {
      setState("idle");
      setAppliedNow(0);
      setPicked({});
      setAdds([]);
      setMessage("");
      setSource("");
    }
  };

  const send = async () => {
    if (checkingTrust) return setErr("確実で送れるか確認しています。少し待ってから送ってください");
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
    // 指摘はいつも利用者の権限で先に保存する（確実の項目があっても同じ。2026-12-03 作り直し）
    let { error } = await sb.from("building_reports").insert(row);
    // ログインの期限切れで断られたときは、ログインを更新してもう一度だけ送る
    if (error && /jwt|token|expired/i.test(error.message)) {
      await sb.auth.refreshSession().catch(() => undefined);
      ({ error } = await sb.from("building_reports").insert(row));
    }
    if (error) {
      setState("error");
      setErr(`送信できませんでした（${error.message}）。時間をおいてもう一度お試しください。`);
      return;
    }
    // 管理者が「確実」にした項目があれば、保存できたあとで、その項目だけすぐ反映するようサーバーに頼む。
    // 指摘はもう保存されているので、ここで失敗しても消えない（管理ページで反映できる）
    if (cs.some((c) => c.sure)) {
      const token = (await sb.auth.getSession()).data.session?.access_token;
      const r = await fetch("/api/admin-reports", {
        method: "POST",
        headers: { authorization: `Bearer ${token ?? ""}`, "content-type": "application/json" },
        body: JSON.stringify({ action: "apply_sure", building_id: row.building_id, changes: cs }),
      }).catch(() => null);
      const data = r ? await r.json().catch(() => ({})) : {};
      if (r?.ok) {
        setAppliedNow(Number(data?.applied ?? 0));
        const sureCount = cs.filter((c) => c.sure).length;
        if (Number(data?.applied ?? 0) < sureCount) setErr(`確実の${sureCount}項目のうち${sureCount - Number(data?.applied ?? 0)}項目は形が合わずすぐには反映できませんでした。管理ページで反映してください。`);
        // 反映した修正を読み直す（ページを開き直さなくても、カードと地図に出る）
        reloadOverrides();
      }
      else setErr(`指摘は保存しました。確実の項目をすぐ反映できなかったので、管理ページで反映してください（${data?.error ?? "回線を確かめてください"}）。`);
    }
    setState("sent");
  };

  const toggle = (f: Fact) =>
    setPicked((p) => {
      const n = { ...p };
      if (n[f.id]) delete n[f.id];
      else n[f.id] = { after: "", remove: false, floors: "", from: "", to: "", sure: isOwner };
      return n;
    });
  const setPick = (id: string, patch: Partial<Pick>) => setPicked((x) => ({ ...x, [id]: { ...x[id], ...patch } }));

  const addKinds: [string, string][] = [
    // 竣工年は上の一覧の「竣工年」で直せるので、ここには出さない（2026-12-08 利用者指示）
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
                <p>
                  {appliedNow > 0
                    ? `指摘を受け付け、確実の${appliedNow}項目をすぐに反映しました（カードと地図にもう出ています）。ほかの項目は確認のうえで反映します。`
                    : "指摘を受け付けました。ありがとうございます。確認のうえで反映します。"}
                </p>
                {err && (
                  <p className="error" role="alert">
                    {err}
                  </p>
                )}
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
                  <p className="muted small">会社が途中で変わったときは、前の会社に「いつまで」、新しい会社に「いつから」を入れてください（例：2019年までは A社、2019年からは B社）。</p>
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
                              {f.period && <span className="muted">（{f.period}）</span>}
                            </span>
                          </label>
                          {p && (
                            <div className="report__edit">
                              {!p.remove &&
                                (f.field === "company" ? (
                                  <>
                                    <CompanyInput value={p.after} label={`${f.label}の修正後`} onChange={(v) => setPick(f.id, { after: v })} />
                                    <input type="text" value={p.floors} maxLength={60} placeholder="関わる階（任意。例：1〜3階）" aria-label="関わる階" onChange={(e) => setPick(f.id, { floors: e.target.value })} />
                                    <PeriodInput from={p.from} to={p.to} onChange={(x) => setPick(f.id, x)} />
                                    <span className="muted small">会社名はそのままで期間だけ足すときは、会社名を空のままにしてください。</span>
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
                              <SureCheck trusted={isAdmin} checking={checkingTrust} checked={!!p.sure} onChange={(v) => setPick(f.id, { sure: v })} />
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>

                  {adds.map((a, i) => {
                    const setAdd = (patch: Partial<Add>) => setAdds((x) => x.map((y, j) => (j === i ? { ...y, ...patch } : y)));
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
                            <PeriodInput from={a.from} to={a.to} onChange={(x) => setAdd(x)} />
                          </>
                        )}
                        <SureCheck trusted={isAdmin} checking={checkingTrust} checked={!!a.sure} onChange={(v) => setAdd({ sure: v })} />
                        <button type="button" className="btn" aria-label="この行を消す" onClick={() => setAdds((x) => x.filter((_, j) => j !== i))}>
                          ×
                        </button>
                      </div>
                    );
                  })}
                  <button type="button" className="btn" onClick={() => setAdds((x) => [...x, { kind: addKinds.some(([k]) => k === "company:general_contractor") ? "company:general_contractor" : addKinds[0][0], value: "", floors: "", from: "", to: "", sure: isOwner }])}>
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
