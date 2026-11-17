/**
 * REIT（不動産投資法人）の資産運用会社の株主構成（各社公式サイトの会社概要の記載のまま）
 *
 * - 対象は「資産運用会社への出資比率」。建物・REIT（投資法人）そのものへの出資比率ではない（スコープを混同しない）
 * - 比率は出典の数字そのまま。合計が100%にならなくても補完・正規化しない
 * - 出典URLのない記録、0〜100%の範囲外の比率を含む記録は表示しない
 * - 出典に比率が書かれていない株主は pct を null にする（株主が1社だけでも100%とはみなさない）
 */

export interface ReitShareholder {
  name: string;
  /** 出典に書かれた比率。書かれていなければ null */
  pct: number | null;
}
export interface ReitSponsor {
  asset_manager: string;
  shareholders: ReitShareholder[];
  source_url: string;
  checked_at: string;
  /** 出典の記載の補足（例：比率の記載がなく、沿革に「親会社」とある） */
  note?: string;
}
export interface ReitSponsorsFile {
  note?: string;
  reits: Record<string, ReitSponsor>;
}

/** 表示してよい記録か（出典URLあり・株主1社以上・比率が0〜100の範囲） */
export function isPublishableSponsor(s: ReitSponsor | null | undefined): s is ReitSponsor {
  if (!s || !/^https?:\/\//.test(s.source_url ?? "") || !s.asset_manager || !s.shareholders?.length) return false;
  return s.shareholders.every((h) => !!h.name && (h.pct === null || (typeof h.pct === "number" && Number.isFinite(h.pct) && h.pct > 0 && h.pct <= 100)));
}

/** 比率の大きい順（同率・比率の記載なしは出典の順。記載なしは後ろ） */
export function sortedShareholders(s: ReitSponsor): ReitShareholder[] {
  return s.shareholders.map((h, i) => ({ h, i })).sort((a, b) => (b.h.pct ?? -1) - (a.h.pct ?? -1) || a.i - b.i).map((x) => x.h);
}

/** 出典の比率の合計（表示用。補正には使わない）。比率の記載がない株主がいれば null */
export function totalPct(s: ReitSponsor): number | null {
  if (s.shareholders.some((h) => h.pct === null)) return null;
  return Math.round(s.shareholders.reduce((a, h) => a + (h.pct ?? 0), 0) * 1000) / 1000;
}

/** REIT 名の表記ゆれ（全角半角・空白・中黒）をそろえる。「One リート」「森トラスト・リート」「投資法人 みらい」など */
export const normReitName = (s: string) => s.normalize("NFKC").replace(/[\s・･]/g, "");

/** REIT 名から株主データを引く（表記ゆれを吸収する） */
export function findSponsor(file: ReitSponsorsFile | null | undefined, reit: string): ReitSponsor | undefined {
  if (!file) return undefined;
  if (file.reits[reit]) return file.reits[reit];
  const k = normReitName(reit);
  for (const [name, s] of Object.entries(file.reits)) if (normReitName(name) === k) return s;
  return undefined;
}

/** 会社名の一覧から REIT（投資法人）だけを、表記ゆれをまとめて取り出す（所有・運営などの役割は問わない） */
export function reitNames(companies: Iterable<string>): string[] {
  const seen = new Map<string, string>();
  for (const c of companies) if (c.includes("投資法人") && !seen.has(normReitName(c))) seen.set(normReitName(c), c);
  return [...seen.values()];
}

/**
 * スポンサー（資産運用会社の筆頭株主）。同率1位が複数なら全員。「〇〇系」の判断はせず、出典の比率だけを示す。
 * 比率の記載がないときは、株主が1社だけならその会社、複数なら決めない（空）
 */
export function leadShareholders(s: ReitSponsor): ReitShareholder[] {
  const nums = s.shareholders.filter((h) => h.pct !== null);
  if (!nums.length) return s.shareholders.length === 1 ? [...s.shareholders] : [];
  const top = Math.max(...nums.map((h) => h.pct as number));
  return sortedShareholders(s).filter((h) => h.pct === top);
}
