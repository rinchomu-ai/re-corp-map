import { useEffect, useState } from "react";

/** 建物の区分（public/data/tenure.json。コード表は domain/tenure.ts）。必要になったときだけ読む */

export { tenureInfo } from "../domain/tenure";

let promise: Promise<Record<string, string>> | null = null;
function load() {
  promise ??= fetch(`${import.meta.env.BASE_URL}data/tenure.json`)
    .then((r) => (r.ok ? r.json() : { codes: {} }))
    .then((j) => (j.codes ?? {}) as Record<string, string>)
    .catch(() => ({}));
  return promise;
}

/** 全建物の区分表（絞り込み用。読み込めるまで null） */
export function useTenureMap(enabled: boolean): Record<string, string> | null {
  const [m, setM] = useState<Record<string, string> | null>(null);
  useEffect(() => {
    if (enabled) load().then(setM);
  }, [enabled]);
  return m;
}

export function useTenure(cid: string | undefined): string | null {
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => {
    setCode(null);
    if (!cid) return;
    let live = true;
    load().then((m) => live && setCode(m[cid] ?? null));
    return () => { live = false; };
  }, [cid]);
  return code;
}
