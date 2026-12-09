/**
 * 階数と高さが矛盾する建物の判定（scripts/heights/height-conflicts.ts と管理ページが使う）。2026-12-09
 * 高さ÷地上階数：2.2 m 未満＝低すぎ、6 m 超（階数4以上）＝高すぎ。地下階数は見ない
 */
export interface HeightSources {
  plateau: number | null;
  osmHeight: number | null;
  osmLevels: number | null;
  textHeight: number | null;
  textLevels: number | null;
  wdLevels: number | null;
}
export const MIN_PER_FLOOR = 2.2;
export const MAX_PER_FLOOR = 6;
/** 階数の出どころが1つでも自動で直す、1階あたりの高さの上限（m） */
export const SINGLE_SOURCE_RATIO = 1.5;
export type ConflictKind = "plateau_low" | "plateau_high" | "osm_low" | "osm_high" | "text_low" | "text_high";
export interface Conflict {
  kind: ConflictKind;
  ratio: number;
  reason: string;
  /** 実測（PLATEAU）を使わないことで自動で直せる */
  autoFix: boolean;
}

/** 階数（地上）の出どころごとの値。1以上のものだけ */
function levelList(s: HeightSources): { src: string; n: number }[] {
  const out: { src: string; n: number }[] = [];
  for (const [src, n] of [["OSM", s.osmLevels], ["資料", s.textLevels], ["Wikidata", s.wdLevels]] as [string, number | null][]) if (n !== null && n >= 1 && n <= 100) out.push({ src, n });
  return out;
}
const lowFor = (h: number, n: number) => n >= 3 && h / n < MIN_PER_FLOOR;
const highFor = (h: number, n: number) => n >= 4 && h / n > MAX_PER_FLOOR;

/** 矛盾があれば種類と理由を返す。優先順：実測 > OSM の高さ > 資料の高さ。なければ null */
export function classifyConflict(s: HeightSources): Conflict | null {
  const lv = levelList(s);
  if (!lv.length) return null;
  const pairs: ["plateau" | "osm" | "text", string, number | null][] = [
    ["plateau", "実測（PLATEAU）", s.plateau],
    ["osm", "OSM の高さ", s.osmHeight],
    ["text", "資料の高さ", s.textHeight],
  ];
  for (const [k, label, h] of pairs) {
    if (!h) continue;
    for (const dir of ["low", "high"] as const) {
      const bad = lv.filter((l) => (dir === "low" ? lowFor(h, l.n) : highFor(h, l.n)));
      if (!bad.length) continue;
      const worst = bad.reduce((a, b) => (dir === "low" ? (a.n > b.n ? a : b) : a.n < b.n ? a : b));
      const ratio = Math.round((h / worst.n) * 100) / 100;
      const reason = `${label}${Math.round(h * 10) / 10} m に対し ${worst.src}の${worst.n}階（1階あたり${ratio} m で${dir === "low" ? "低すぎ" : "高すぎ"}）`;
      let autoFix = false;
      if (k === "plateau" && dir === "low") {
        // 階数が2つ以上の出どころで一致、または OSM の高さが階数と合っている
        const counts = new Map<number, number>();
        lv.forEach((l) => counts.set(l.n, (counts.get(l.n) ?? 0) + 1));
        const agreed = [...counts.entries()].some(([n, c]) => c >= 2 && lowFor(h, n));
        const osmOk = !!s.osmHeight && lv.some((l) => l.n >= 3) && !lv.some((l) => lowFor(s.osmHeight!, l.n) || highFor(s.osmHeight!, l.n)) && s.osmHeight > h;
        // 階数の出どころが1つでも、1階あたり1.5 m 未満（43階で4.7 m など）は実測が一部の棟だけを測ったと見なす（2026-12-09 ユーザー指示「名前なしも直して」）。
        // ただし実測を外したあとに使われる OSM の高さ・資料の高さが、階数と合っていること
        const restOk = [s.osmHeight, s.textHeight].every((x) => !x || !lv.some((l) => lowFor(x, l.n) || highFor(x, l.n)));
        autoFix = agreed || osmOk || (ratio < SINGLE_SOURCE_RATIO && restOk);
      }
      return { kind: `${k}_${dir}` as ConflictKind, ratio, reason, autoFix };
    }
  }
  return null;
}
