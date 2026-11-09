/**
 * REIT（不動産投資法人）の資産運用会社の株主構成（各社公式サイトの会社概要の記載のまま）
 *
 * - 対象は「資産運用会社への出資比率」。建物・REIT（投資法人）そのものへの出資比率ではない（スコープを混同しない）
 * - 比率は出典の数字そのまま。合計が100%にならなくても補完・正規化しない
 * - 出典URLのない記録、0〜100%の範囲外の比率を含む記録は表示しない
 */

export interface ReitShareholder {
  name: string;
  pct: number;
}
export interface ReitSponsor {
  asset_manager: string;
  shareholders: ReitShareholder[];
  source_url: string;
  checked_at: string;
}
export interface ReitSponsorsFile {
  note?: string;
  reits: Record<string, ReitSponsor>;
}

/** 表示してよい記録か（出典URLあり・株主1社以上・比率が0〜100の範囲） */
export function isPublishableSponsor(s: ReitSponsor | null | undefined): s is ReitSponsor {
  if (!s || !/^https?:\/\//.test(s.source_url ?? "") || !s.asset_manager || !s.shareholders?.length) return false;
  return s.shareholders.every((h) => !!h.name && typeof h.pct === "number" && Number.isFinite(h.pct) && h.pct > 0 && h.pct <= 100);
}

/** 比率の大きい順（同率は出典の順） */
export function sortedShareholders(s: ReitSponsor): ReitShareholder[] {
  return s.shareholders.map((h, i) => ({ h, i })).sort((a, b) => b.h.pct - a.h.pct || a.i - b.i).map((x) => x.h);
}

/** 出典の比率の合計（表示用。補正には使わない） */
export function totalPct(s: ReitSponsor): number {
  return Math.round(s.shareholders.reduce((a, h) => a + h.pct, 0) * 1000) / 1000;
}
