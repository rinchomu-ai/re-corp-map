/**
 * 地図（OSM）に名前のない建物に、資料の物件名を付ける（カードの呼び名用。関係は作らない）
 *   npx tsx scripts/ingest/extra-names.ts
 * 出力: data/ingest/osm/extra-names.json  { cid: { lng, lat, names: [[物件名, "name:出典"]] } }（publish.ts が地域ごとに配信）
 *
 * 資料
 *  - マンションナビの照合記録（ops/state/condo/星/星.tsv）の「位置・階数」の行：物件の住所から70m以内で、階数が±1で合った建物。
 *    1棟に別名の物件が2件以上当たったものは使わない。号棟・東西などの違いだけなら1つと数える
 *  - マンションナビの全国当て直し（../re-corp-map-work/condo-tiles/星.json）：住所の点を含む建物に当たった物件名
 * 画面では「地図に建物名なし。マンションナビの物件名を位置から推定・未確認」と出す
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const norm = (s: string) => s.normalize("NFKC").replace(/[\s・･\-ー－]/g, "").toLowerCase();
const base = (s: string) => norm(s).replace(/(\d+|[ⅰ-ⅻⅠ-Ⅻ]+)?(号棟|番館|棟)$|[東西南北]棟$|(east|west|north|south|tower)$/i, "");

// 建物の位置（重点エリア・県ごとの5階以上の一覧）
const pos = new Map<string, [number, number]>();
for (const f of readdirSync(join(ROOT, "data/focus")).filter((x) => x.endsWith(".json"))) {
  try {
    const j = JSON.parse(readFileSync(join(ROOT, "data/focus", f), "utf8"));
    for (const r of j.rows ?? []) if (r.cid && typeof r.lng === "number") pos.set(r.cid, [r.lng, r.lat]);
  } catch {
    /* 一覧でないファイル */
  }
}
const cand = new Map<string, Set<string>>();
const add = (cid: string, name: string) => {
  if (!cid || !name) return;
  (cand.get(cid) ?? cand.set(cid, new Set()).get(cid)!).add(name.trim());
};
// 1. 照合記録の「位置・階数」（地図に名前のない建物だけ）
const SD = join(ROOT, "ops/state/condo");
for (const run of readdirSync(SD)) {
  const d = join(SD, run);
  if (!statSync(d).isDirectory()) continue;
  for (const f of readdirSync(d).filter((x) => x.endsWith(".tsv")))
    for (const l of readFileSync(join(d, f), "utf8").split(/\r?\n/)) {
      const c = l.split("\t");
      if (c.length >= 13 && !c[1] && c[10] === "位置・階数") add(c[0], c[3]);
    }
}
// 2. 全国当て直しの結果
const CT = join(ROOT, "../re-corp-map-work/condo-tiles");
if (existsSync(CT))
  for (const f of readdirSync(CT).filter((x) => x.endsWith(".json") && !x.startsWith("status")))
    for (const [cid, b] of Object.entries<any>(JSON.parse(readFileSync(join(CT, f), "utf8")))) add(cid, b.name);

// 地図に名前のある建物は除く（全国の建物名の索引）
const named = new Set<string>();
const idx = join(ROOT, "../re-corp-map-work/out/osm-name-index.json");
if (existsSync(idx)) for (const list of Object.values<any[]>(JSON.parse(readFileSync(idx, "utf8")))) for (const b of list) named.add(b.cid);
// 位置：名前のない高い建物の一覧（scripts/tiles/unnamed-tall.ts）からも補う
const tall = join(ROOT, "../re-corp-map-work/out/unnamed-tall.json");
if (existsSync(tall)) for (const [cid, lng, lat] of JSON.parse(readFileSync(tall, "utf8"))) if (!pos.has(cid)) pos.set(cid, [lng, lat]);

const out: Record<string, { lng: number; lat: number; names: [string, string][] }> = {};
let multi = 0, noPos = 0;
for (const [cid, names] of cand) {
  if (named.has(cid)) continue;
  const bases = new Set([...names].map(base));
  if (bases.size !== 1) { multi++; continue; }
  const p = pos.get(cid);
  if (!p) { noPos++; continue; }
  // 号棟の違いだけなら、いちばん短い名前を使う
  const name = [...names].sort((a, b) => a.length - b.length)[0];
  out[cid] = { lng: p[0], lat: p[1], names: [[name, "name:マンションナビ"]] };
}
// ほかの資料の名前（マンションナビの名前がない建物だけ。先に書いたものを優先）
//  東京都の総合設計（sogo-names.ts）→ 計画書・届出（doc-names.ts）→ 国土地理院の地図の注記（gsi-anno.ts）
for (const [file, label] of [["sogo-names.json", "東京都の総合設計"], ["doc-names.json", "計画書・届出"], ["gsi-names.json", "国土地理院の注記"]] as const) {
  const f = join(ROOT, "data/ingest/osm", file);
  let n = 0;
  if (existsSync(f))
    for (const [cid, b] of Object.entries<any>(JSON.parse(readFileSync(f, "utf8")).buildings))
      if (!out[cid] && !named.has(cid)) { out[cid] = b; n++; }
  console.log(`${label}から ${n}棟`);
}
writeFileSync(join(ROOT, "data/ingest/osm/extra-names.json"), JSON.stringify({ generated_at: new Date().toISOString(), buildings: out }) + "\n");
console.log(`物件名を付けた建物 ${Object.keys(out).length}棟（別名が重なって使わなかった ${multi}・位置なし ${noPos}）`);
