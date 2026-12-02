/**
 * 「建物候補としてタップできる建物」の条件（全建物は表示し、選べる対象だけを絞る）
 *
 * 方針（2026-11-04 ユーザー決定）:
 *  - 住宅・小規模建物・学校などは地図に表示するが、建物候補としては選べない
 *  - 企業が関わる可能性が高い建物（中高層・商業系タグ・名称あり）を候補にする
 *  - OSMの種類タグは大半が "yes"（種類不明。渋谷周辺で93%）のため、種類だけでなく階数・高さ・名称も使う
 *
 * 判定に使うのはソースのタグ値のみ。条件は変更しやすいようここに集約し、
 * 地図の描画式（MapLibre expression）とテスト用の関数を同じ定義から作る。
 */

/** これらの種類タグの建物は、名称・階数があっても候補にしない */
export const EXCLUDED_TYPES = [
  "school",
  "kindergarten",
  "shrine",
  "temple",
  "church",
  "toilets",
  "hut",
  "shed",
  "cabin",
  "garage",
  "garages",
  "carport",
  "roof",
  "farm_auxiliary",
  "greenhouse",
] as const;

/** 住宅系タグ：低層なら候補にしない（高層の集合住宅は開発会社等が関わるため候補に残す） */
export const LOW_RISE_EXCLUDED_TYPES = ["house", "detached", "semidetached_house", "terrace", "bungalow", "residential"] as const;

/** これらの種類タグの建物は、規模によらず候補にする */
export const INCLUDED_TYPES = [
  "commercial",
  "office",
  "retail",
  "hotel",
  "apartments",
  "industrial",
  // 工場（2026-12-02 ユーザー指示「工場なのに押せない」）
  "factory",
  "manufacture",
  "warehouse",
  "train_station",
  "transportation",
  "supermarket",
  "hospital",
  "mixed_use",
] as const;

export const MIN_LEVELS = 5;
export const MIN_HEIGHT_M = 15;

export interface CandidateTags {
  building: string | null;
  name: string | null;
  height: number | null;
  levels: number | null;
}

export function isTappableCandidate(t: CandidateTags): boolean {
  const type = t.building ?? "yes";
  const tall = (t.levels ?? 0) >= MIN_LEVELS || (t.height ?? 0) >= MIN_HEIGHT_M;
  if ((EXCLUDED_TYPES as readonly string[]).includes(type)) return false;
  if ((LOW_RISE_EXCLUDED_TYPES as readonly string[]).includes(type)) return tall;
  if ((INCLUDED_TYPES as readonly string[]).includes(type)) return true;
  if (tall) return true;
  if (t.name && t.name.trim()) return true;
  return false;
}

/**
 * 同じ条件の MapLibre 式。props のキー名はタイル側（building/name/height/levels）。
 * 実測の高さ（PLATEAU）は feature-state "ph" にあり、高さタグがなくてもこれで高い建物と判定する
 */
export function tappableExpression(keys = { building: "building", name: "name", height: "height", levels: "levels" }): unknown[] {
  const type = ["to-string", ["coalesce", ["get", keys.building], "yes"]];
  const tall = [
    "any",
    [">=", ["to-number", ["get", keys.levels], 0], MIN_LEVELS],
    [">=", ["to-number", ["get", keys.height], 0], MIN_HEIGHT_M],
    [">=", ["to-number", ["feature-state", "ph"], 0], MIN_HEIGHT_M],
  ];
  return [
    "case",
    ["match", type, [...EXCLUDED_TYPES], true, false],
    false,
    ["match", type, [...LOW_RISE_EXCLUDED_TYPES], true, false],
    tall,
    ["match", type, [...INCLUDED_TYPES], true, false],
    true,
    tall,
    true,
    ["!=", ["to-string", ["coalesce", ["get", keys.name], ""]], ""],
  ];
}
