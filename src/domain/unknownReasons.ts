/**
 * 会社などが分からない理由（2026-12-31 ユーザー指示「わからないならわからない理由もかけるようにしてほしい」）
 * - 利用者・管理者が書いた理由：指摘の「わからない理由」。上書きの表の note に「わからない理由：」を付けて保存する（表は変えない）
 * - 調べた記録：public/data/unknown-reasons.json（publish.ts が data/focus/research.json から作る。{ cid: [調べた年月, 役割] }）
 * 「調べたが見つからない」と「まだ調べていない」は必ず分けて出す
 */
import { useEffect, useState } from "react";
import { versioned } from "../data/dataVersion";

export const REASON_PREFIX = "わからない理由：";
/** [調べた年月（202611）, 見つからなかった役割。空ならどの会社も見つからなかった] */
export type Searched = [number, string[]];

const ROLE: Record<string, string> = { general_contractor: "施工会社", developer: "開発・建築主", owner: "所有者", operator: "運営者", property_manager: "管理会社", designer: "設計者" };
/** 指摘の入力欄に出す例 */
export const REASON_EXAMPLES = ["公開資料に載っていない", "個人の所有で公表されていない", "建物の名前が分からない", "建て替え・計画中でまだ決まっていない", "資料によって会社が違う"];

/** 調べた記録にする年月と役割。調べた形跡（見つからなかったという記録）がなければ null */
export function searchedOf(r: { checked_at?: string; unknown?: unknown[]; memo?: string; relations: unknown[] }): Searched | null {
  const ym = Number((r.checked_at ?? "").slice(0, 7).replace("-", ""));
  if (!ym) return null;
  const roles = (r.unknown ?? []).filter((x): x is string => typeof x === "string" && x in ROLE);
  if (roles.length) return [ym, roles];
  return !r.relations.length && /確認できず|見つから|一致する物件なし/.test(r.memo ?? "") ? [ym, []] : null;
}

/** カードに出す文。会社が1つでもあれば、調べても見つからなかった役割だけを書く */
export function reasonLines(x: { roles: ReadonlySet<string>; hasName: boolean; written: readonly string[]; searched: Searched | null }): string[] {
  const when = x.searched ? `${Math.floor(x.searched[0] / 100)}年${x.searched[0] % 100}月` : "";
  const out = [...x.written];
  if (x.roles.size) {
    const miss = (x.searched?.[1] ?? []).filter((r) => !x.roles.has(r)).map((r) => ROLE[r]);
    if (miss.length) out.push(`${miss.join("・")}は、公開資料を調べましたが見つかりませんでした（${when}）`);
  } else if (!out.length) {
    if (x.searched) out.push(`公開資料を調べましたが、会社が確認できる記載は見つかりませんでした（${when}）`);
    else out.push(x.hasName ? "この建物はまだ調べていません" : "建物の名前が公開データになく、まだ調べられていません");
  }
  return out;
}

let loading: Promise<Record<string, Searched>> | null = null;
const load = () =>
  (loading ??= fetch(versioned(`${import.meta.env.BASE_URL}data/unknown-reasons.json`))
    .then((r) => (r.ok ? (r.json() as Promise<{ buildings: Record<string, Searched> }>) : { buildings: {} }))
    .then((j) => j.buildings)
    .catch(() => ((loading = null), {})));

/** 調べた記録。読み終わるまで undefined、記録がなければ null */
export function useSearched(cid: string): Searched | null | undefined {
  const [v, set] = useState<Record<string, Searched>>();
  useEffect(() => {
    let on = true;
    void load().then((j) => on && set(j));
    return () => void (on = false);
  }, []);
  return v && (v[cid.replace(/^osm:/, "")] ?? null);
}
