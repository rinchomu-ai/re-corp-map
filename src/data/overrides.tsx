/**
 * 管理者が反映した修正（Supabase の building_overrides 表）を、サイトの表示に上書きする
 * - 建物名・竣工年・役割ごとの会社（変更・追加・削除）
 * - ページを開いたときに1回だけ全部読む（1,000行ずつ）。読めないときは上書きなし
 */
import { versioned } from "./dataVersion";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useFacility } from "./facilities";
import { supabase } from "../auth/auth";
import type { HintBuilding, HintItem, HintsFile } from "../domain/hints";
import { companyKey } from "../domain/companyName";
import { REASON_PREFIX } from "../domain/unknownReasons";

export interface OverrideRow {
  id: number;
  building_key: string;
  /** note は細かい詳細・豆知識（利用者の指摘の詳細欄から。2026-12-03） */
  field: "name" | "completion_year" | "company" | "height" | "levels" | "basement" | "note";
  role: string | null;
  action: "change" | "add" | "remove";
  before: string | null;
  after: string | null;
  /** 会社が関わる階（例：22階以上）。あれば会社名のあとに出す */
  floors?: string | null;
  /** 会社が関わっていた期間（"2019" か "2019-04"）。いつからだけ・いつまでだけでもよい */
  valid_from?: string | null;
  valid_to?: string | null;
}
export interface BuildingOverride {
  name?: string;
  /** 推定の名前（位置から推定・Web で調べた未確認の名前）を「違う」と外した（2026-12-06） */
  nameRemoved?: boolean;
  completion_year?: string;
  height?: string;
  levels?: string;
  /** 地下の階数（2026-12-06） */
  basement?: string;
  companies: OverrideRow[];
  /** 会社などが分からない理由（指摘の「わからない理由」。2026-12-31） */
  reasons?: string[];
  /** 細かい詳細・豆知識（古い順） */
  notes?: string[];
}

/** 役割の表示名（Hints の役割と同じ） */
export const ROLE_OPTIONS: [string, string][] = [
  ["operator", "運営者"],
  ["owner", "所有者"],
  ["developer", "開発・分譲・建築主"],
  ["designer", "設計者"],
  ["general_contractor", "施工"],
  ["property_manager", "管理会社"],
  ["tenant", "テナント"],
  ["other", "設置者"],
];
const roleLabel = (role: string | null) => ROLE_OPTIONS.find(([r]) => r === role)?.[1] ?? role ?? "";

/** 行の一覧を建物ごとにまとめる（あとから反映したものほど優先） */
export function groupOverrides(rows: OverrideRow[]): Map<string, BuildingOverride> {
  const m = new Map<string, BuildingOverride>();
  for (const r of [...rows].sort((a, b) => a.id - b.id)) {
    const key = r.building_key.replace(/^osm:/, "");
    let o = m.get(key);
    if (!o) m.set(key, (o = { companies: [] }));
    if (r.field === "name" && r.action === "remove") {
      o.name = undefined;
      o.nameRemoved = true;
    } else if (r.field === "name" && r.after) {
      o.name = r.after;
      o.nameRemoved = false;
    }
    else if (r.field === "completion_year" && r.after) o.completion_year = r.after;
    else if (r.field === "height" && r.after) o.height = r.after;
    else if (r.field === "levels" && r.after) o.levels = r.after;
    else if (r.field === "basement" && r.after) o.basement = r.after;
    else if (r.field === "company") o.companies.push(r);
    else if (r.field === "note" && r.after?.startsWith(REASON_PREFIX)) (o.reasons ??= []).push(r.after.slice(REASON_PREFIX.length));
    else if (r.field === "note" && r.after) (o.notes ??= []).push(r.after);
  }
  return m;
}

/** 会社の情報に、反映した修正（変更・追加・削除）を重ねる */
export function applyCompanyOverrides(items: HintItem[], ops: OverrideRow[]): HintItem[] {
  let out = [...items];
  for (const op of ops) {
    // 書き方違い・支店の違いは同じ会社とみなす
    const same = (i: HintItem) => i.role === op.role && !!op.before && companyKey(i.company) === companyKey(op.before);
    // 階があれば会社名のあとに付ける（例：アスコットジャパン（22階以上））
    const shown = op.after ? (op.floors ? `${op.after}（${op.floors}）` : op.after) : null;
    if (op.action === "remove") out = out.filter((i) => !same(i));
    else if (op.action === "change" && out.some(same))
      out = out.map((i) =>
        same(i) ? { ...i, company: shown ?? i.company, estimated: false, flags: ["利用者の指摘で修正"], valid_from: op.valid_from ?? i.valid_from, valid_to: op.valid_to ?? i.valid_to } : i,
      );
    else if (shown && !out.some((i) => i.role === op.role && i.company === shown))
      out.push({
        key: `override:${op.id}`,
        role: op.role ?? "other",
        role_label: roleLabel(op.role),
        company: shown,
        company_wikidata: "",
        valid_from: op.valid_from ?? null,
        valid_to: op.valid_to ?? null,
        reference_urls: [],
        flags: ["利用者の指摘で修正"],
        source: "research",
      });
  }
  return out;
}

/**
 * 会社の一覧・絞り込み・検索に使う参考情報に、反映した修正の会社を重ねる（2026-12-03 ユーザー指示「指摘で入れた会社も会社数に入るように」）。
 * 建物のカードは useHints が別に重ねるので、この結果はカードには使わない（二重に重ねない）。
 * 新しい会社は会社の番号を持たないので、名前から「ov:会社名」を付ける（同じ名前の会社が地図の一覧にあればそちらにまとまる）
 */
export function mergeOverridesIntoHints(file: HintsFile | null, map: Map<string, BuildingOverride>): HintsFile | null {
  if (!file || !map.size) return file;
  const buildings = { ...file.buildings };
  let changed = false;
  for (const [key, o] of map) {
    if (!o.companies.length) continue;
    const base = buildings[key] ?? { building_label: o.name ?? "", wikidata_item: "", lng: null, lat: null, items: [] };
    const items = applyCompanyOverrides(base.items, o.companies).map((i) => (i.company_wikidata ? i : { ...i, company_wikidata: `ov:${i.company}` }));
    buildings[key] = { ...base, building_label: o.name ?? base.building_label, items };
    changed = true;
  }
  return changed ? { ...file, buildings } : file;
}

/** 反映した修正の一覧（建物の鍵 → 修正） */
export function useOverrideMap(): Map<string, BuildingOverride> {
  return useContext(Ctx).map;
}

export function applyOverrides(b: HintBuilding, o: BuildingOverride): HintBuilding {
  return { ...b, building_label: o.name ?? b.building_label, items: o.companies.length ? applyCompanyOverrides(b.items, o.companies) : b.items };
}

interface OverrideState {
  map: Map<string, BuildingOverride>;
  /** 建物ごとの行（同じ施設の棟の行を合わせるため） */
  rows: Map<string, OverrideRow[]>;
  /** 読み直す（指摘を反映したとき、ページを開き直さなくても表示に出すため。2026-12-03） */
  reload: () => void;
}
const Ctx = createContext<OverrideState>({ map: new Map(), rows: new Map(), reload: () => {} });

const CACHE_KEY = "rcm.overrides.v1";
/** 前回読めた修正（この端末だけ。読めなければ空） */
function readCachedRows(): OverrideRow[] {
  try {
    const v = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null") as unknown;
    return Array.isArray(v) ? (v as OverrideRow[]) : [];
  } catch {
    return [];
  }
}
function writeCachedRows(list: OverrideRow[]): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(list));
  } catch {
    // 容量切れ・プライベートモードなどは覚えないだけ
  }
}
/** 修正の行から、表示に使う形を作る */
export function toState(list: OverrideRow[]): { map: Map<string, BuildingOverride>; rows: Map<string, OverrideRow[]> } {
  const rows = new Map<string, OverrideRow[]>();
  for (const r of list) {
    const k = r.building_key.replace(/^osm:/, "");
    rows.set(k, [...(rows.get(k) ?? []), r]);
  }
  return { map: groupOverrides(list), rows };
}

export function OverridesProvider({ children }: { children: React.ReactNode }) {
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  // 前回読めた修正を先に出す（読み込みが遅い・失敗したときに、名前・色・高さが消えないように。2026-12-06）
  const [dbRows, setDbRows] = useState<OverrideRow[]>(() => readCachedRows());
  // 資料で確かめた建物名（data/curated/name-overrides.json → public/data/name-overrides.json）。利用者の修正より先に重ね、あとから入った修正が勝つ
  const [fixedRows, setFixedRows] = useState<OverrideRow[]>([]);
  useEffect(() => {
    let alive = true;
    fetch(versioned("/data/name-overrides.json"))
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { names?: Record<string, string> } | null) => {
        if (!alive || !j?.names) return;
        setFixedRows(Object.entries(j.names).map(([k, name], i) => ({ id: -1 - i, building_key: k, field: "name" as const, role: null, action: "change" as const, before: null, after: name })));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const state = useMemo(() => toState([...fixedRows, ...dbRows]), [fixedRows, dbRows]);
  useEffect(() => {
    const sb = supabase();
    if (!sb) return;
    let alive = true;
    // サーバーは1回に1,000行までしか返さないので、1,000行ずつ全部読む（2026-12-06：1,000行を超えて、新しい修正が読まれていなかった）
    void (async () => {
      // 途中で失敗したら、途中までの内容で上書きしない（前は空や途中までの内容で上書きし、名前・色・高さが消えていた。2026-12-06）。
      // 少し待って3回まで読み直し、それでもだめなら今の表示のまま
      for (let attempt = 0; attempt < 3 && alive; attempt++) {
        if (attempt) await new Promise((r) => setTimeout(r, 2000 * attempt));
        const list: OverrideRow[] = [];
        let ok = true;
        for (let from = 0; ; from += 1000) {
          const { data, error } = await sb
            .from("building_overrides")
            .select("id,building_key,field,role,action,before,after,floors,valid_from,valid_to")
            .order("id")
            .range(from, from + 999);
          if (error || !data) {
            ok = false;
            break;
          }
          list.push(...(data as OverrideRow[]));
          if (data.length < 1000) break;
        }
        if (!alive) return;
        if (!ok) continue;
        writeCachedRows(list);
        setDbRows(list);
        return;
      }
    })();
    return () => {
      alive = false;
    };
  }, [nonce]);
  const value = useMemo(() => ({ ...state, reload }), [state, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** 修正の一覧を読み直す関数（指摘を反映したあとに呼ぶ） */
export function useReloadOverrides(): () => void {
  return useContext(Ctx).reload;
}

/** その建物に反映した修正（なければ null）。cid は "way/123" でも "osm:way/123" でもよい */
export function useBuildingOverride(cid: string | null | undefined): BuildingOverride | null {
  const { map, rows } = useContext(Ctx);
  const fac = useFacility(cid);
  const k = cid ? cid.replace(/^osm:/, "") : "";
  return useMemo(() => {
    if (!k) return null;
    // 同じ施設の棟（役割の違う棟を除く）は、どの棟に入れた修正も施設の全部の棟に出す
    // 敷地でまとめた大学・病院（c:…）は棟が多く、高さも名前も棟ごとに違うので、その棟の修正だけ（2027-01-03）
    if (fac && !fac.isSeparate && !fac.id.startsWith("c:")) {
      const all = fac.core.flatMap((c) => rows.get(c.replace(/^osm:/, "")) ?? []);
      if (!all.length) return null;
      return groupOverrides(all.map((r) => ({ ...r, building_key: k }))).get(k) ?? null;
    }
    return map.get(k) ?? null;
  }, [map, rows, fac, k]);
}

/** 竣工年の表示（"2017" → 2017年、"2017-04" → 2017年4月。ほかはそのまま） */
export function formatCompletion(v: string | null | undefined): string {
  if (!v) return "";
  const m = v.match(/^(\d{4})-(\d{1,2})$/);
  if (m) return `${m[1]}年${Number(m[2])}月`;
  return /^\d{4}$/.test(v) ? `${v}年` : v;
}

/** 建物名を反映した建物の鍵（管理ページで「名前のない建物」の一覧から外すため） */
export function useNamedOverrideKeys(): Set<string> {
  const { rows } = useContext(Ctx);
  return useMemo(() => new Set([...rows].filter(([, rs]) => rs.some((r) => r.field === "name" && r.after)).map(([k]) => k)), [rows]);
}

/** 「違う」と外した推定の名前（地図のラベルから外す。同じ名前のラベルは全部外れる。2026-12-06） */
export function useRemovedNames(): Set<string> {
  const { map, rows } = useContext(Ctx);
  return useMemo(() => {
    const out = new Set<string>();
    for (const [k, rs] of rows) if (map.get(k)?.nameRemoved) for (const r of rs) if (r.field === "name" && r.action === "remove" && r.before) out.add(r.before);
    return out;
  }, [map, rows]);
}

/** 1階あたりの高さの目安（地図の階数からの高さと同じ） */
const FLOOR_M = 3.3;
/**
 * 修正で入れた高さ・階数から、地図の立体に使う高さ（m）を出す（2026-12-02 ユーザー指示「書かれているメートルで表示されていない」）。
 * カードの表示と同じ順にそろえる：直した高さ（いちばん優先）、直した階数×3.3m（元の階数の代わり。実測・高さのタグより下）
 */
export function overrideRenderHeight(o: Pick<BuildingOverride, "height" | "levels">): { height: number | null; levelsHeight: number | null } {
  const h = Number(String(o.height ?? "").normalize("NFKC").replace(/m$/i, "").trim());
  const l = Number(String(o.levels ?? "").normalize("NFKC").replace(/階$/, "").trim());
  return {
    height: o.height && Number.isFinite(h) && h > 0 ? h : null,
    levelsHeight: o.levels && Number.isFinite(l) && l > 0 ? Math.round(l * FLOOR_M * 10) / 10 : null,
  };
}

/** 修正で高さ・階数を入れた建物の、地図の立体に使う高さ（建物の鍵 → 直した高さ・直した階数からの高さ） */
export function useOverrideHeights(): Map<string, { height: number | null; levelsHeight: number | null }> {
  const { map } = useContext(Ctx);
  return useMemo(() => {
    const out = new Map<string, { height: number | null; levelsHeight: number | null }>();
    for (const [k, o] of map) {
      const r = overrideRenderHeight(o);
      if (r.height !== null || r.levelsHeight !== null) out.set(k, r);
    }
    return out;
  }, [map]);
}

/** 修正を反映した建物の鍵（地図の色付け用）：会社を入れた建物と、名前・竣工などだけの建物 */
export function useOverrideKeySets(): { company: Set<string>; other: Set<string> } {
  const { rows } = useContext(Ctx);
  return useMemo(() => {
    const company = new Set<string>();
    const other = new Set<string>();
    for (const [k, rs] of rows) {
      if (rs.some((r) => r.field === "company" && r.action !== "remove" && r.after)) company.add(k);
      else if (rs.some((r) => r.after)) other.add(k);
    }
    return { company, other };
  }, [rows]);
}
