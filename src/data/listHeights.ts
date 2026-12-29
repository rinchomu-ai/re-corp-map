/** 一覧の「高さ順」に使う高さ。最初に使うときに1回だけ読む（src/domain/listHeight.ts） */
import { useEffect, useState } from "react";
import { versioned } from "./dataVersion";
import { useOverrideHeights } from "./overrides";

type Heights = Record<string, number>;
let cache: Promise<Heights> | null = null;
function load(): Promise<Heights> {
  cache ??= fetch(versioned(`${import.meta.env.BASE_URL}data/list-heights.json`)).then((r) => {
    if (!r.ok) throw new Error(String(r.status));
    return r.json() as Promise<Heights>;
  });
  cache.catch(() => (cache = null)); // 失敗は覚えない
  return cache;
}

/** 高さを引く関数。on になるまで読まない。読み込み中は "loading"、読めなければ "error" */
export function useListHeights(on: boolean): "loading" | "error" | ((cid: string | undefined) => number | null) {
  const [data, setData] = useState<Heights | "error" | null>(null);
  const fixed = useOverrideHeights();
  useEffect(() => {
    if (!on) return;
    let alive = true;
    setData((d) => (d === "error" ? null : d));
    load().then(
      (h) => alive && setData(h),
      () => alive && setData("error"),
    );
    return () => {
      alive = false;
    };
  }, [on]);
  if (data === null) return "loading";
  if (data === "error") return "error";
  return (cid) => {
    if (!cid) return null;
    // 指摘で直した高さ・階数がいちばん優先（カードと同じ）
    const o = fixed.get(cid);
    if (o?.height) return o.height;
    const h = data[cid] ?? null;
    if (h !== null && h > 0) return h;
    return o?.levelsHeight ? -Math.round(o.levelsHeight) : h;
  };
}
