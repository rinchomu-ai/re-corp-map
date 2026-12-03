/**
 * 東京23区の高さ30m以上で、地図に名前のない建物に、位置から名前を付ける（2026-12-03 ユーザー指示「高さ30m以上の東京の建物は名前と建物情報が欠けてそう。まずスクリプトで行ける範囲で」）
 *   npx tsx scripts/tall/tall-names.ts [japan-buildings.pmtiles]
 * 先に scripts/tall/tall-audit.ts・plateau-names.ts・wikidata-names.ts を流しておく
 *
 * 名前の付け方（上から順に、最初に決まったもの。どれも「位置から推定・未確認」として出す）
 *   1. 地図（OSM）の名前のある建物の内側に、この建物の中心がある（大きな建物の一部分として描かれている）→ その名前
 *   2. PLATEAU 2022年度の名前（gml:name）のある建物の足もとに、この建物の中心がある → その名前
 *   3. Wikidata の建物の位置が、この建物の内側にある（1つだけのとき）→ その名前
 * 建物の情報（Wikidata の階数・完成年・設計者）は、名前の有無にかかわらず、位置が内側にある建物に付ける（1つだけのとき）
 * 出力: data/ingest/osm/tall-names.json  { buildings: { cid: { lng, lat, names: [[名前, "name:出典"]] } } }（publish.ts が施設名と同じ地域ごとのファイルに足す）
 *       data/ingest/osm/tall-info.json   { buildings: { cid: { lng, lat, floors, year, architect, qid } } }
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const ROOT = join(import.meta.dirname, "..", "..");
const WORK = join(ROOT, "..", "re-corp-map-work", "tall");
const file = process.argv[2] ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
type Ring = number[][];
type Tall = { h: number; lng: number; lat: number; ring: Ring; osm_name: string; poi: string[]; research_name: string };
const tall = JSON.parse(readFileSync(join(WORK, "t23-tall.json"), "utf8")).rows as Record<string, Tall>;

/** 点が輪の内側か */
export function inside(lng: number, lat: number, ring: Ring): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const area = (r: Ring) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
const center = (r: Ring): [number, number] => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];

// 位置で引く格子（約100m）
const G = 0.001;
const key = (lng: number, lat: number) => `${Math.floor(lng / G)},${Math.floor(lat / G)}`;
function grid<T extends { ring: Ring }>(list: T[]) {
  const m = new Map<string, T[]>();
  for (const x of list) {
    const xs = x.ring.map((p) => p[0]), ys = x.ring.map((p) => p[1]);
    for (let a = Math.floor(Math.min(...xs) / G); a <= Math.floor(Math.max(...xs) / G); a++)
      for (let b = Math.floor(Math.min(...ys) / G); b <= Math.floor(Math.max(...ys) / G); b++) (m.get(`${a},${b}`) ?? m.set(`${a},${b}`, []).get(`${a},${b}`)!).push(x);
  }
  return (lng: number, lat: number) => m.get(key(lng, lat)) ?? [];
}

// 1. 地図（OSM）の名前のある建物
const fh = await open(file, "r");
const source: Source = { getKey: () => file, getBytes: async (o, l) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } };
const pm = new PMTiles(source);
const hd = await pm.getHeader();
const Z = hd.maxZoom, n = 2 ** Z;
const lon2x = (lon: number) => Math.floor(((lon + 180) / 360) * n);
const lat2y = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
const BOX = [139.56, 35.52, 139.92, 35.82];
const named: { cid: string; name: string; ring: Ring }[] = [];
const seen = new Set<string>();
for (let x = lon2x(BOX[0]); x <= lon2x(BOX[2]); x++)
  for (let y = lat2y(BOX[3]); y <= lat2y(BOX[1]); y++) {
    const t = await pm.getZxy(Z, x, y);
    if (!t?.data) continue;
    let buf = Buffer.from(t.data);
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
    const L = new VectorTile(new Pbf(buf)).layers.building;
    if (!L) continue;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      const name = String(f.properties.name ?? "").trim();
      const cid = String(f.properties.cid ?? "");
      if (!name || !cid || seen.has(cid)) continue;
      seen.add(cid);
      const g = f.toGeoJSON(x, y, Z).geometry as { type: string; coordinates: any };
      const ring: Ring = g.type === "Polygon" ? g.coordinates[0] : g.type === "MultiPolygon" ? g.coordinates[0][0] : [];
      if (ring.length >= 4) named.push({ cid, name, ring });
    }
  }
const osmAt = grid(named);

// 2. PLATEAU 2022年度の名前
const pl: { name: string; ring: Ring; h: number | null }[] = [];
const PN = join(WORK, "plateau-names.ndjson");
if (existsSync(PN))
  for (const l of readFileSync(PN, "utf8").split("\n")) {
    if (!l) continue;
    const r = JSON.parse(l);
    pl.push({ name: r.name, ring: r.rings[0], h: r.h });
  }
const plAt = grid(pl);

// 3. Wikidata
type Wd = { qid: string; name: string; lng: number; lat: number; floors: number | null; year: string | null; owner: string | null; architect: string | null; types?: string[] };
// 建物そのものの種類（P31）：超高層建築物・高層建築物・建築物・オフィスビル・ホテル・病院・ショッピングセンター・商業施設・百貨店・集合住宅・住宅建築。
// 寺社・駅・橋・坂・公園などは、高い建物の中や近くにあっても建物の名前ではないので使わない。取り壊されたもの（Q19860854）も使わない
const BUILDING_TYPES = new Set(["Q11303", "Q18142", "Q41176", "Q1021645", "Q27686", "Q16917", "Q11315", "Q655686", "Q216107", "Q13402009", "Q11755880", "Q1577547"]);
const isBuildingType = (t: string[] = []) => t.some((x) => BUILDING_TYPES.has(x)) && !t.includes("Q19860854");
const wd: Wd[] = existsSync(join(WORK, "wikidata.json")) ? JSON.parse(readFileSync(join(WORK, "wikidata.json"), "utf8")) : [];
const wdGrid = new Map<string, Wd[]>();
for (const w of wd) (wdGrid.get(key(w.lng, w.lat)) ?? wdGrid.set(key(w.lng, w.lat), []).get(key(w.lng, w.lat))!).push(w);
const wdIn = (ring: Ring) => {
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  const out: Wd[] = [];
  for (let a = Math.floor(Math.min(...xs) / G); a <= Math.floor(Math.max(...xs) / G); a++)
    for (let b = Math.floor(Math.min(...ys) / G); b <= Math.floor(Math.max(...ys) / G); b++) for (const w of wdGrid.get(`${a},${b}`) ?? []) if (inside(w.lng, w.lat, ring)) out.push(w);
  return out;
};

// 0. 1棟ずつ Web で調べた名前（data/curated/tall-research-names.json。住所と高さで照合。2026-12-03 ユーザー指示「高い順に調べて」）。いちばん優先
type Researched = { name: string; confidence: "high" | "medium"; basis?: string; sources?: string[] };
const RN = join(ROOT, "data/curated/tall-research-names.json");
const researched: Record<string, Researched> = existsSync(RN) ? JSON.parse(readFileSync(RN, "utf8")).buildings : {};
const names: Record<string, { lng: number; lat: number; names: [string, string][] }> = {};
const info: Record<string, { lng: number; lat: number; floors: number | null; year: string | null; architect: string | null; qid: string; name: string }> = {};
const stat: Record<string, number> = {};
const bump = (k: string) => (stat[k] = (stat[k] ?? 0) + 1);
for (const [cid, t] of Object.entries(tall)) {
  const [lng, lat] = center(t.ring);
  const ws = wdIn(t.ring);
  // 中に入っている寺社・店・駅・診療所など（建物そのものではないもの）は使わない。大学・学校は敷地全体の創立年になりやすいので情報にも使わない
  const NOT_BUILDING = /(神社|稲荷|寺|院$|画廊|クリニック|郵便局|駅|劇場|配水塔|大学|学校|高校|中学校|小学校|公園|庭園|博物館|美術館)$/;
  const HOSPITAL = /病院$/;
  const wsB = ws.filter((w) => isBuildingType(w.types) && (!NOT_BUILDING.test(w.name) || HOSPITAL.test(w.name)));
  const w1 = new Set(wsB.map((w) => w.qid)).size === 1 && new Set(ws.map((w) => w.qid)).size === 1 ? wsB[0] : null;
  if (w1 && (w1.floors || w1.year || w1.architect) && !(w1.year && !w1.floors && !w1.architect && (HOSPITAL.test(w1.name) || (w1.types ?? []).includes("Q16917")))) {
    // 病院・百貨店などは Wikidata の年が「創立・開業」で、今の建物の完成年ではないことが多いので年は出さない
    const orgYear = HOSPITAL.test(w1.name) || /百貨店|店$|メディカルセンター$/.test(w1.name) || (w1.types ?? []).some((t) => t === "Q16917" || t === "Q216107");
    info[cid] = { lng: +lng.toFixed(6), lat: +lat.toFixed(6), floors: w1.floors, year: orgYear ? null : w1.year, architect: w1.architect, qid: w1.qid, name: w1.name };
    bump("情報（Wikidata）");
  }
  if (t.osm_name || t.research_name || t.poi.length) continue;
  bump("名前なし");
  const a = area(t.ring);
  const parent = osmAt(lng, lat).filter((o) => o.cid !== cid && inside(lng, lat, o.ring) && area(o.ring) >= a * 0.8).sort((p, q) => area(p.ring) - area(q.ring))[0];
  let got: [string, string] | null = null;
  const rs = researched[cid];
  if (rs?.name) got = [rs.name, rs.confidence === "high" ? "name:Web調査（住所と高さが一致）" : "name:Web調査（住所か高さだけ一致）"];
  if (!got && parent) got = [parent.name, "name:地図の重なる建物"];
  if (!got) {
    const p = plAt(lng, lat).filter((p) => inside(lng, lat, p.ring)).sort((p, q) => area(p.ring) - area(q.ring))[0];
    // 郵便局・交番などは大きな建物の中のテナントのことが多いので、建物名には使わない
    if (p && !/(郵便局|交番|派出所|出張所|博物館)$/.test(p.name)) got = [p.name, "name:PLATEAU"];
  }
  if (!got && w1) got = [w1.name, "name:Wikidata"];
  if (!got) continue;
  bump(`名前（${got[1].slice(5)}）`);
  names[cid] = { lng: +lng.toFixed(6), lat: +lat.toFixed(6), names: [got] };
}
mkdirSync(join(ROOT, "data/ingest/osm"), { recursive: true });
writeFileSync(join(ROOT, "data/ingest/osm/tall-names.json"), JSON.stringify({ note: "東京23区の高さ30m以上で地図に名前のない建物の名前（位置から推定・未確認。scripts/tall/tall-names.ts）", buildings: names }));
writeFileSync(join(ROOT, "data/ingest/osm/tall-info.json"), JSON.stringify({ note: "東京23区の高さ30m以上の建物の階数・完成年・設計者（Wikidata、位置から推定。scripts/tall/tall-names.ts）", buildings: info }));
console.log({ 対象: Object.keys(tall).length, OSMの名前つき: named.length, PLATEAUの名前つき: pl.length, Wikidata: wd.length, ...stat });
