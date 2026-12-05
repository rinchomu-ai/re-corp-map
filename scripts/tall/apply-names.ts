/**
 * scripts/tall/tall-names.ts の結果を、配信中の地域ごとのファイルにだけ足す（publish.ts を全部流さずに出すため。2026-12-03）
 *   npx tsx scripts/tall/apply-names.ts
 * - public/data/names/r/<地域>.json：名前のない建物の呼び名（"name:出典" を先頭に。すでに資料の物件名があれば足さない）
 * - public/data/names/l/<地域>.json：地図のラベル（同じ位置・同じ名前がなければ足す）
 * - public/data/tall/r/<地域>.json：階数・完成年・設計者（作り直す）
 * - public/data/tall/unconfirmed.json：片方だけ一致（未確認）の名前の一覧（管理ページで確かめる）
 * 次に publish.ts を流したときも同じ結果になる（publish.ts も同じファイルを読む）
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeUnconfirmed } from "./unconfirmed";

const ROOT = join(import.meta.dirname, "..", "..");
const rd = <T,>(p: string, d: T): T => (existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as T) : d);
const regionOf = (lng: number, lat: number) => `${Math.floor(lat * 4)}_${Math.floor(lng * 4)}`;
const tn = rd<{ buildings: Record<string, { lng: number; lat: number; names: [string, string][] }> }>(join(ROOT, "data/ingest/osm/tall-names.json"), { buildings: {} });
const ti = rd<{ buildings: Record<string, { lng: number; lat: number }> }>(join(ROOT, "data/ingest/osm/tall-info.json"), { buildings: {} });

const byR = new Map<string, [string, (typeof tn.buildings)[string]][]>();
for (const e of Object.entries(tn.buildings)) (byR.get(regionOf(e[1].lng, e[1].lat)) ?? byR.set(regionOf(e[1].lng, e[1].lat), []).get(regionOf(e[1].lng, e[1].lat))!).push(e);
let addR = 0, addL = 0;
for (const [key, list] of byR) {
  const rp = join(ROOT, `public/data/names/r/${key}.json`);
  const r = rd<Record<string, [string, string][]>>(rp, {});
  const lp = join(ROOT, `public/data/names/l/${key}.json`);
  const l = rd<[number, number, string, number][]>(lp, []);
  const have = new Set(l.map((x) => `${x[0]},${x[1]},${x[2]}`));
  for (const [cid, b] of list) {
    if (!(r[cid] ?? []).some(([, k]) => k.startsWith("name:"))) {
      r[cid] = [...b.names.slice(0, 1), ...(r[cid] ?? [])].slice(0, 5);
      addR++;
    }
    const lab: [number, number, string, number] = [+b.lng.toFixed(6), +b.lat.toFixed(6), b.names[0][0], 1];
    if (!have.has(`${lab[0]},${lab[1]},${lab[2]}`)) {
      l.push(lab);
      addL++;
    }
  }
  mkdirSync(join(ROOT, "public/data/names/r"), { recursive: true });
  mkdirSync(join(ROOT, "public/data/names/l"), { recursive: true });
  writeFileSync(rp, JSON.stringify(r) + "\n");
  writeFileSync(lp, JSON.stringify(l) + "\n");
}
rmSync(join(ROOT, "public/data/tall"), { recursive: true, force: true });
const by = new Map<string, Record<string, unknown>>();
for (const [cid, b] of Object.entries(ti.buildings)) {
  const { lng, lat, ...rest } = b as { lng: number; lat: number } & Record<string, unknown>;
  (by.get(regionOf(lng, lat)) ?? by.set(regionOf(lng, lat), {}).get(regionOf(lng, lat))!)[cid] = rest;
}
mkdirSync(join(ROOT, "public/data/tall/r"), { recursive: true });
for (const [key, m] of by) writeFileSync(join(ROOT, `public/data/tall/r/${key}.json`), JSON.stringify(m) + "\n");
const unconfirmed = writeUnconfirmed(ROOT);
console.log({ 未確認の名前: unconfirmed, 呼び名を足した建物: addR, ラベルを足した: addL, 地域: byR.size, 建物の情報: Object.keys(ti.buildings).length, 情報の地域: by.size });
