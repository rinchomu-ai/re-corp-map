/**
 * 建物の一覧を「高さ順」に並べるための高さ（2026-12-29 ユーザー指示）
 * 全国の会社情報がある建物の高さを1つにまとめたファイル data/list-heights.json（公開のとき scripts/hints/build-list-heights.ts が作る）を、
 * 「高さ順」を押したときにだけ読む。値は m。マイナスは、階数からの目安・資料からの未確認の値（絶対値が高さ）
 * 決め方は建物カード（info.tsx の heightText）と同じ順：実測 → 高さのタグ → 資料の高さ → 階数からの目安 → 資料の階数からの目安 → 似た建物からの目安
 */
import type { MatchRow } from "./matchList";

/** 1階あたりの高さの目安（m） */
export const FLOOR_HEIGHT_M = 3.3;

export function listHeight(measured: number | null, height: number | null, levels: number | null, text: { height: number | null; levels: number | null; guess?: number | null } | null): number | null {
  const ok = (n: number | null | undefined): n is number => typeof n === "number" && n > 0 && n < 700;
  const r = (n: number) => Math.round(n * 10) / 10;
  if (ok(measured)) return r(measured);
  if (ok(height)) return r(height);
  if (ok(text?.height)) return -r(text!.height!);
  if (ok(levels)) return -Math.round(levels * FLOOR_HEIGHT_M);
  if (ok(text?.levels)) return -Math.round(text!.levels! * FLOOR_HEIGHT_M);
  if (ok(text?.guess)) return -Math.max(1, Math.round(text!.guess!));
  return null;
}

export function formatListHeight(h: number | null | undefined): string {
  if (!h) return "高さ不明";
  return h > 0 ? `${h}m` : `約${-h}m（目安）`;
}

/** 高い順（高さが分からない建物は最後。同じ高さなら元の順＝近い順のまま） */
export function sortByHeight(rows: MatchRow[], heightOf: (r: MatchRow) => number | null | undefined): MatchRow[] {
  return rows
    .map((r) => ({ r, h: Math.abs(heightOf(r) ?? 0) }))
    .sort((a, b) => b.h - a.h)
    .map((x) => x.r);
}
