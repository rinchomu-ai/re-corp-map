/**
 * 調査データの文章（施工実績の「規模:地上35階 地下3階」、物件概要の「高さ99.9m」など）から、建物ごとの階数・高さを取り出す
 *   npx tsx scripts/heights/text-heights.ts
 * 2026-12-03 ユーザー指示「オフィスビルやホテルなのに高さ9mはおかしい。スクリプトで高さを取得して徐々に減らしたい」
 *
 * - 読むもの: data/focus/research.json と data/focus/pending/*.json・data/focus/area-*.json（どれも { cid: { name, relations[{note}], memo } } の形）
 * - 同じ建物で値が食い違うとき（「地上35階（ウエスト）／地上32階（イースト）」のような複数棟の書き方など）は使わない
 * - 地下の階数・「階建て」でない書き方（○階部分など）は使わない。1〜120階、高さ 3〜400m の範囲だけ
 * 出力: public/data/heights/text.json  { heights: { cid: [高さm|null, 階数|null] } }
 *   地図は、実測（PLATEAU）・OSM の高さ・指摘で直した値がない建物にだけ使う（src/map/MapView.tsx）
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
type B = { name?: string | null; memo?: string; relations?: { note?: string }[] };

const files = [
  "data/focus/research.json",
  ...readdirSync(join(ROOT, "data/focus")).filter((f) => /^area-.*\.json$/.test(f)).map((f) => `data/focus/${f}`),
  ...readdirSync(join(ROOT, "data/focus/pending")).filter((f) => f.endsWith(".json")).map((f) => `data/focus/pending/${f}`),
];

/** 全角数字を半角に */
const nfkc = (s: string) => s.normalize("NFKC");
const LEVELS = /地上\s*(\d{1,3})\s*階/g;
// 地下の階数（2026-12-06 ユーザー指示「地下何階まであるかも階数のところに出す」）
const BASEMENT = /地下\s*(\d{1,2})\s*階/g;
const HEIGHT = /(?:最高(?:部)?)?高さ\s*[:：]?\s*(?:約|およそ)?\s*(\d{1,3}(?:\.\d{1,3})?)\s*(?:m|ｍ|メートル)(?![2²㎡])/g;

const lv = new Map<string, Set<number>>();
const ht = new Map<string, Set<number>>();
const bs = new Map<string, Set<number>>();
let read = 0;
for (const f of files) {
  if (!existsSync(join(ROOT, f))) continue;
  let j: unknown;
  try {
    j = JSON.parse(readFileSync(join(ROOT, f), "utf8"));
  } catch {
    continue;
  }
  const blds = ((j as { buildings?: Record<string, B> }).buildings ?? j) as Record<string, B>;
  if (!blds || typeof blds !== "object" || Array.isArray(blds)) continue;
  read++;
  for (const [cid, b] of Object.entries(blds)) {
    if (!/^(way|relation)\/\d+$/.test(cid) || !b || typeof b !== "object") continue;
    const text = nfkc([b.memo ?? "", ...(b.relations ?? []).map((r) => r?.note ?? "")].join("／"));
    for (const m of text.matchAll(LEVELS)) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 120) (lv.get(cid) ?? lv.set(cid, new Set()).get(cid)!).add(n);
    }
    for (const m of text.matchAll(BASEMENT)) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 10) (bs.get(cid) ?? bs.set(cid, new Set()).get(cid)!).add(n);
    }
    for (const m of text.matchAll(HEIGHT)) {
      const h = Number(m[1]);
      if (h >= 3 && h <= 400) (ht.get(cid) ?? ht.set(cid, new Set()).get(cid)!).add(Math.round(h * 10) / 10);
    }
  }
}

// [高さ, 地上の階数, 地下の階数]（地下は3つ目。前の版の読み手は2つ目までしか見ない）
const out: Record<string, [number | null, number | null] | [number | null, number | null, number]> = {};
let conflictL = 0, conflictH = 0;
for (const cid of new Set([...lv.keys(), ...ht.keys(), ...bs.keys()])) {
  const ls = [...(lv.get(cid) ?? [])], hs = [...(ht.get(cid) ?? [])];
  // 食い違う値は使わない（高さは 1m 以内の差なら同じとみなし、大きいほう）
  const l = ls.length === 1 ? ls[0] : null;
  if (ls.length > 1) conflictL++;
  const hsOk = hs.length && Math.max(...hs) - Math.min(...hs) <= 1;
  const h = hsOk ? Math.max(...hs) : null;
  if (hs.length && !hsOk) conflictH++;
  const bsl = [...(bs.get(cid) ?? [])];
  const b = bsl.length === 1 ? bsl[0] : null;
  if (l === null && h === null && b === null) continue;
  out[cid] = b !== null ? [h, l, b] : [h, l];
}
mkdirSync(join(ROOT, "public/data/heights"), { recursive: true });
writeFileSync(
  join(ROOT, "public/data/heights/text.json"),
  JSON.stringify({ source: "調査データの文章（施工会社の実績・物件概要など）の「地上◯階」「地下◯階」「高さ◯m」。未確認", created_at: new Date().toISOString().slice(0, 10), heights: out }) + "\n",
);
const vals = Object.values(out);
console.log({ files: read, buildings: vals.length, withHeight: vals.filter((v) => v[0] !== null).length, withLevels: vals.filter((v) => v[1] !== null).length, conflictLevelsSkipped: conflictL, conflictHeightSkipped: conflictH });
