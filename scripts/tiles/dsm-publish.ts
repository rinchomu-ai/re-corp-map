/**
 * 県の航空測量から計算した高さ（dsm-heights.ts --write の出力）を、地図が読む形にする（2026-12-30）
 *   npx tsx scripts/tiles/dsm-publish.ts → public/data/plateau/dsm28-<i>-<j>.json と index.json（by 付きの地域）
 *   … --pref=42 → 長崎県の点群（las-heights.py の h-<区画>.json）から dsm42-*.json。建物の中の点の上から25%の高さ（佐世保の実測442棟で、ずれの中央0.6m・3m以内86%）
 * 使う値：建物の中の DSM の上から10%の高さ − DEM の中央。PLATEAU の実測がある10,276棟で、ずれの中央0.4m・3m以内92%
 * 外すもの：2.5m未満（測量のあとに建った・屋根だけ）、建物の中の高さがばらばら（となりの建物や木がかぶる）、
 *   階数と合わない（1階あたり2.3〜7mの外）、測量（2010〜2018年度）より後の2010年以降に建ったと分かっている建物
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = join(import.meta.dirname, "../.."), OUT = join(ROOT, "public/data/plateau"), NAGA = process.argv.includes("--pref=42"), PRE = NAGA ? "dsm42" : "dsm28", STEP = 0.05;
const J = (p: string) => JSON.parse(readFileSync(p, "utf8"));
type Raw = Record<string, [number, number, number, number, number | null, number, number?, number?]>;
const ND = join(ROOT, "../re-corp-map-work/dsm/naga");
// 長崎は [中央, 25%, 10%, 1%, 階数, 広さ, 経度, 緯度, 実測, 高さタグ]。上から25%の値を使い、高さタグのある建物は除く
const raw: Raw = NAGA
  ? (Object.fromEntries(readdirSync(ND).filter((f) => /^h-.*\.json$/.test(f)).flatMap((f) => Object.entries(J(join(ND, f)) as Record<string, number[]>)).filter(([, v]) => !v[9]).map(([c, v]) => [c, [v[0], v[1], v[1], v[3], v[4], v[5], v[6], v[7]]])) as Raw)
  : J(join(ROOT, "../re-corp-map-work/dsm/hyogo-raw.json"));
const BY = NAGA ? "長崎県の航空測量" : "兵庫県の航空測量";
const SRC = NAGA ? "長崎県「オープンナガサキ」の3次元点群データ（長崎県、CC BY 4.0）を加工して計算" : "兵庫県「全域数値地形図_ポータル」（2010〜2018年度。DSM−DEM）を産総研の標高タイルから計算";
const plat = new Set<string>(), years = new Map<string, number>(), floors = new Map<string, number>();
for (const f of readdirSync(OUT)) if (f.endsWith(".json") && f !== "index.json" && !f.startsWith("dsm")) {
  const a = J(join(OUT, f)) as { heights?: Record<string, number>; floors?: Record<string, [number, number]>; years?: Record<string, number> };
  for (const c of Object.keys(a.heights ?? {})) plat.add(c);
  for (const [c, y] of Object.entries(a.years ?? {})) years.set(c, y);
  for (const [c, v] of Object.entries(a.floors ?? {})) if (v[0]) floors.set(c, v[0]);
}
const text = J(join(ROOT, "public/data/heights/text.json")).heights as Record<string, (number | null)[]>;
// 調査の文章・資料に出てくる竣工年（2010年以降なら使わない）
const newer = new Set<string>();
for (const f of readdirSync(join(ROOT, "public/data/hd"))) for (const [c, b] of Object.entries(J(join(ROOT, "public/data/hd", f)))) if (raw[c] && /(竣工|完成|築年|建築年|新築)[^0-9]{0,8}20(1\d|2\d)|20(1\d|2\d)年[^。]{0,8}(竣工|完成|築)/.test(JSON.stringify(b))) newer.add(c);
const n: Record<string, number> = {}, no = (k: string) => (n[k] = (n[k] ?? 0) + 1);
const cells = new Map<string, { bbox: [number, number, number, number]; heights: Record<string, number> }>();
for (const [c, [p50, , p90, , lv0, , lng, lat]] of Object.entries(raw)) {
  if (lng == null || lat == null) { no("位置なし"); continue; }
  if (plat.has(c)) { no("PLATEAUあり"); continue; }
  if (p90 > 320) { no("高すぎる"); continue; }
  if (p90 < 2.5) { no("低すぎる"); continue; }
  if ((years.get(c) ?? 0) >= 2010 || newer.has(c)) { no("測量より新しい"); continue; }
  if (p90 > 12 && p50 < p90 * 0.35) { no("ばらつき"); continue; }
  const lv = lv0 ?? floors.get(c) ?? text[c]?.[1] ?? null;
  if (lv && (p90 / lv < 2.3 || p90 / lv > 7)) { no("階数と合わない"); continue; }
  const i = Math.floor(lng / STEP + 1e-9), j = Math.floor(lat / STEP + 1e-9), k = `${PRE}-${i}-${j}`;
  const e = cells.get(k) ?? cells.set(k, { bbox: [+(i * STEP).toFixed(3), +(j * STEP).toFixed(3), +((i + 1) * STEP).toFixed(3), +((j + 1) * STEP).toFixed(3)], heights: {} }).get(k)!;
  e.heights[c] = p90;
  no("入れた");
}
for (const f of readdirSync(OUT)) if (f.startsWith(`${PRE}-`)) rmSync(join(OUT, f));
for (const [k, e] of cells) writeFileSync(join(OUT, `${k}.json`), JSON.stringify({ source: SRC, heights: e.heights }) + "\n");
const idx = join(OUT, "index.json"), cur = existsSync(idx) ? J(idx) : {};
writeFileSync(idx, JSON.stringify({ ...cur, areas: [...(cur.areas ?? []).filter((a: { key: string }) => !a.key.startsWith(`${PRE}-`)), ...[...cells].map(([key, e]) => ({ key, bbox: e.bbox, by: BY }))] }) + "\n");
console.log(n, "マス", cells.size);
