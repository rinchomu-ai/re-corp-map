/**
 * PLATEAU の建物ごとの階数・地下階・建築年・名前（scripts/tiles/plateau-attrs.ts の出力）を、配信用のファイルに入れる。
 *   npx tsx scripts/tiles/plateau-attrs-merge.ts
 *
 * 1. 高さの地域ファイル（public/data/plateau/<マス>.json）に、そのマスの建物の
 *      floors: { cid: [地上階, 地下階] }・years: { cid: 建築年 } を足す（アプリの src/domain/plateau.ts が読む）
 * 2. 地図の建物名がない建物の PLATEAU の名前を、名前の手がかり（data/ingest/osm/plateau-names.json、extra-names と同じ形）にする
 *    位置はマスの中心（名前の配信は 0.25度の地域ごとなので、それで足りる）
 * 2026-12-17 ユーザー指示「合流して公開」。出典：3D都市モデル（Project PLATEAU）国土交通省、CC BY 4.0
 */
import { existsSync, readdirSync, readFileSync as rf, writeFileSync as wf } from "node:fs";

// 書き込んだ直後のファイルをウイルス対策ソフトが開いていると、開けないことがある（errno -4094）。少し待ってやり直す
const retry = <T>(f: () => T): T => {
  for (let i = 0; ; i++) {
    try {
      return f();
    } catch (e) {
      if (i >= 8) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500 * (i + 1));
    }
  }
};
const readFileSync = (p: string, enc: "utf8") => retry(() => rf(p, enc));
const writeFileSync = (p: string, d: string) => retry(() => wf(p, d));
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const ATTRS = join(ROOT, "../re-corp-map-work/plateau/attrs");
const PUB = join(ROOT, "public/data/plateau");

type A = { n?: string; a?: number; b?: number; u?: string; y?: number };
const all = new Map<string, A>();
for (const f of readdirSync(ATTRS).filter((f) => f.endsWith(".json"))) {
  const j = JSON.parse(readFileSync(join(ATTRS, f), "utf8")) as { buildings: Record<string, A> };
  for (const [cid, v] of Object.entries(j.buildings)) all.set(cid, v);
}
console.log("PLATEAU の属性がある建物", all.size);

// 地図の元データ（OSM）に名前がある建物には、名前の手がかりを付けない
const named = new Set<string>();
const idx = join(ROOT, "../re-corp-map-work/out/osm-name-index.json");
if (existsSync(idx)) for (const list of Object.values(JSON.parse(readFileSync(idx, "utf8")) as Record<string, { cid: string }[]>)) for (const b of list) named.add(b.cid);

let files = 0, floors = 0, years = 0;
const names: Record<string, { lng: number; lat: number; names: [string, string][] }> = {};
const used = new Set<string>();
for (const f of readdirSync(PUB).filter((f) => f.endsWith(".json") && f !== "index.json")) {
  const p = join(PUB, f);
  const j = JSON.parse(readFileSync(p, "utf8")) as { bbox?: [number, number, number, number]; heights?: Record<string, number>; floors?: Record<string, [number, number]>; years?: Record<string, number> };
  if (!j.heights) continue;
  const fl: Record<string, [number, number]> = {};
  const yr: Record<string, number> = {};
  for (const cid of Object.keys(j.heights)) {
    const v = all.get(cid);
    if (!v) continue;
    used.add(cid);
    if (v.a || v.b) (fl[cid] = [v.a ?? 0, v.b ?? 0]), floors++;
    if (v.y) (yr[cid] = v.y), years++;
    if (v.n && !named.has(cid) && j.bbox && !/^\d+$/.test(v.n)) names[cid] = { lng: (j.bbox[0] + j.bbox[2]) / 2, lat: (j.bbox[1] + j.bbox[3]) / 2, names: [[v.n, "name:PLATEAU"]] };
  }
  if (!Object.keys(fl).length && !Object.keys(yr).length) continue;
  j.floors = fl;
  j.years = yr;
  writeFileSync(p, JSON.stringify(j));
  files++;
}
writeFileSync(join(ROOT, "data/ingest/osm/plateau-names.json"), JSON.stringify({ generated_at: new Date().toISOString(), source: "3D都市モデル（Project PLATEAU）国土交通省、CC BY 4.0", buildings: names }) + "\n");
console.log({ 書き換えた地域ファイル: files, 階数: floors, 建築年: years, 名前の手がかり: Object.keys(names).length, 高さファイルにない建物: all.size - used.size });
