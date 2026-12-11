/**
 * 建物の区分（用途）のコード表。ここ1か所だけ（スクリプト・バッジ・絞り込みが同じ表を使う。2026-12-11）
 * 値は1文字。小文字＝資料に書いてある、大文字＝建物名の言葉・ブランドからの推定。
 */
export const TENURE_KINDS = [
  { code: "s", label: "分譲" },
  { code: "c", label: "賃貸" },
  { code: "o", label: "オフィス" },
  { code: "m", label: "商業施設" },
  { code: "h", label: "ホテル" },
  { code: "y", label: "病院・医療" },
  { code: "g", label: "学校・大学" },
  { code: "l", label: "物流施設" },
  { code: "p", label: "官公庁・公共" },
  { code: "f", label: "工場" },
  { code: "t", label: "駅・交通" },
  { code: "r", label: "寺社・文化" },
  { code: "a", label: "スポーツ・レジャー" },
  { code: "d", label: "社宅・寮" },
  { code: "k", label: "高齢者住宅" },
] as const;
export type TenureKind = (typeof TENURE_KINDS)[number]["code"];
const LABELS: Record<string, string> = Object.fromEntries(TENURE_KINDS.map((k) => [k.code, k.label]));

export function tenureInfo(code: string): { label: string; estimated: boolean; kind: string } | null {
  const kind = code.toLowerCase();
  const label = LABELS[kind];
  return label ? { label, estimated: code !== kind, kind } : null;
}
/** 建物ID → コード の表から、指定の区分（複数可）に当たる建物か */
export const tenureMatches = (code: string | undefined, kinds: ReadonlySet<string>) => !!code && kinds.has(code.toLowerCase());
