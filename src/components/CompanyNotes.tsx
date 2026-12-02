/** 会社名の補足（国名・系列）を読み込んで使うためのフック。データは1回だけ読む */
import { useEffect, useState } from "react";
import { buildNoteIndex, withNote, type CompanyNote, type CompanyNotesFile } from "../domain/companyNotes";
import type { ReitSponsorsFile } from "../domain/reitSponsors";

let idxPromise: Promise<Map<string, CompanyNote>> | null = null;
function loadIndex() {
  const base = import.meta.env.BASE_URL;
  const get = <T,>(p: string) =>
    fetch(`${base}${p}`)
      .then((r) => (r.ok ? (r.json() as Promise<T>) : null))
      .catch(() => null);
  idxPromise ??= Promise.all([get<CompanyNotesFile>("data/company-notes.json"), get<ReitSponsorsFile>("data/reit-sponsors.json")]).then(([c, s]) =>
    buildNoteIndex(c, s),
  );
  return idxPromise;
}
/** テスト用 */
export function resetCompanyNotesForTest() {
  idxPromise = null;
}

/** 補足の索引そのもの（REIT一覧で「何系か」を出すため。読み込み前は null） */
export function useCompanyNoteIndex(): Map<string, CompanyNote> | null {
  const [idx, setIdx] = useState<Map<string, CompanyNote> | null>(null);
  useEffect(() => {
    let alive = true;
    loadIndex().then((i) => alive && setIdx(i));
    return () => {
      alive = false;
    };
  }, []);
  return idx;
}

/** 会社名に補足を付ける関数を返す（読み込み前は社名のまま） */
export function useCompanyLabel(): (name: string) => string {
  const [idx, setIdx] = useState<Map<string, CompanyNote> | null>(null);
  useEffect(() => {
    let alive = true;
    loadIndex().then((i) => alive && setIdx(i));
    return () => {
      alive = false;
    };
  }, []);
  return (name: string) => (idx ? withNote(idx, name) : name);
}
