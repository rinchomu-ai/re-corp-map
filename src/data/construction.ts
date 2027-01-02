/** 建設中・建設予定の場所（public/data/construction.json）。地図を近づけたときに1回だけ読む */
import { useSyncExternalStore } from "react";
import { versioned } from "./dataVersion";
import type { constructionPublic } from "../domain/construction";

type Data = ReturnType<typeof constructionPublic>;
let data: Data | null = null;
let loading: Promise<Data | null> | null = null;
const subs = new Set<() => void>();
export function loadConstruction(): Promise<Data | null> {
  return (loading ??= fetch(versioned(`${import.meta.env.BASE_URL}data/construction.json`))
    .then((r) => (r.ok ? (r.json() as Promise<Data>) : null))
    .then((d) => {
      data = d;
      subs.forEach((f) => f());
      return d;
    })
    .catch(() => {
      loading = null; // 失敗したら次の機会に読み直す
      return null;
    }));
}
const subscribe = (f: () => void) => {
  subs.add(f);
  void loadConstruction();
  return () => void subs.delete(f);
};
/** この建物が建設中・建設予定の場所の中にあれば、その場所 */
export function useConstructionSite(cid: string) {
  const d = useSyncExternalStore(subscribe, () => data);
  const i = d?.inside[cid];
  return i === undefined ? null : (d?.features[i]?.properties ?? null);
}
