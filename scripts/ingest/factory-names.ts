/**
 * 名前のない工場の建物に、入っている工場の敷地の名前を付ける（2026-12-02 ユーザー指示「工場なのに押せない・名前がない」）
 *   npx tsx scripts/ingest/factory-names.ts [作業フォルダ（osm-factories.py の出力）]
 *
 * - 建物の中心が、名前の付いた工場の敷地（landuse=industrial・man_made=works など）の中にあれば、その敷地の名前を建物名にする
 *   （敷地が重なっていれば、いちばん小さい敷地）。中の施設の名前（poi-names.json）で名前が分かる建物は、そちらを優先して付けない
 * - 敷地にも施設にも名前がない工場は、地図に🏭のマークを出す位置として残す
 * 出力:
 *   data/ingest/osm/factory-names.json  { buildings: { cid: { lng, lat, names: [[名前, "name:工場の敷地（OSM）"]] } } }（publish.ts が名前の表とラベルに足す）
 *   data/ingest/osm/factory-marks.json  { points: [[経度, 緯度], ...] }（publish.ts が地域ごとの public/data/marks/f/<地域>.json にする）
 * ライセンス: ODbL 1.0（© OpenStreetMap contributors）
 */
import { createReadStream, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { poiLabel, type Poi } from "../../src/domain/poiNames";

const ROOT = join(import.meta.dirname, "..", "..");
const DIR = process.argv[2] ?? join(ROOT, "../re-corp-map-work/factories");

type Site = { name: string; rings: [number, number][][]; bbox: [number, number, number, number]; area: number };
const lines = async (f: string, fn: (o: any) => void) => {
  for await (const l of createInterface({ input: createReadStream(f, "utf8"), crlfDelay: Infinity })) {
    if (!l.trim()) continue;
    let o: unknown;
    try {
      o = JSON.parse(l);
    } catch {
      continue; // 名前に改行が入って切れた行は飛ばす
    }
    fn(o);
  }
};
const ringArea = (r: [number, number][]) => {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]);
  return Math.abs(s / 2);
};
const inRing = (x: number, y: number, r: [number, number][]) => {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

// 敷地を 0.02度の格子に入れる
const CELL = 0.02;
const grid = new Map<string, Site[]>();
let nSites = 0;
await lines(join(DIR, "factory-sites.jsonl"), (o) => {
  const s: Site = { ...o, area: o.rings.reduce((a: number, r: [number, number][]) => a + ringArea(r), 0) };
  nSites++;
  for (let x = Math.floor(s.bbox[0] / CELL); x <= Math.floor(s.bbox[2] / CELL); x++)
    for (let y = Math.floor(s.bbox[1] / CELL); y <= Math.floor(s.bbox[3] / CELL); y++) {
      const k = `${x}_${y}`;
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(s);
    }
});

// 近くの会社・工場の地点（OSM の点。scripts/ingest/osm-pois.py の出力）。敷地に名前がないときに使う（推定）
const POI_RADIUS_M = 120;
const PCELL = 0.005;
const pgrid = new Map<string, [number, number, string][]>();
const poisFile = process.env.OSM_POIS ?? join(ROOT, "../re-corp-map-work/out/osm-pois.jsonl");
const COMPANY_KIND = /^(office=(company|industrial|manufacturer|logistics)|craft=(?!photographer|hairdresser|tailor|jeweller|shoemaker|watchmaker|confectionery|caterer|optician)|company=|industrial=|man_made=works)/;
const FACTORY_WORD = /工場|製作所|製鉄所|工業|製作|産業|化学|製薬|食品|電機|電子|精機|機械|鉄工|金属|製紙|樹脂|ゴム|印刷|株式会社|㈱|\(株\)|（株）|有限会社/;
const NOT_FACTORY = /駐車場|公園|神社|寺|コンビニ|ローソン|セブン|ファミリーマート|郵便|銀行|病院|医院|歯科|学校|保育|幼稚園|交番|バス停|駅|店$|店舗|館$|会議所|協会|組合|事務所$|営業所|本社$|ショップ|ストア|商店$|写真|美容|理容|クリニック/;
if (existsSync(poisFile))
  await lines(poisFile, (o: [number, number, string, string]) => {
    const [lng, lat, name, kind] = o;
    // 会社・工房・工場の地点で、工場らしい名前のものだけ（店・事務所などは除く）
    if (NOT_FACTORY.test(name) || !COMPANY_KIND.test(kind) || !FACTORY_WORD.test(name)) return;
    const k = `${Math.floor(lng / PCELL)}_${Math.floor(lat / PCELL)}`;
    (pgrid.get(k) ?? pgrid.set(k, []).get(k)!).push([lng, lat, name]);
  });
const distM = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) * 111_000;
const nearestPoi = (lng: number, lat: number): string | null => {
  let best: { d: number; n: string } | null = null;
  const cx = Math.floor(lng / PCELL), cy = Math.floor(lat / PCELL);
  for (let x = cx - 1; x <= cx + 1; x++)
    for (let y = cy - 1; y <= cy + 1; y++)
      for (const [plng, plat, n] of pgrid.get(`${x}_${y}`) ?? []) {
        const d = distM([lng, lat], [plng, plat]);
        if (d <= POI_RADIUS_M && (!best || d < best.d)) best = { d, n };
      }
  return best?.n ?? null;
};

// 中の施設の名前で建物名が分かる建物（そちらを優先する）
const poiFile = join(ROOT, "data/ingest/osm/poi-names.json");
const poi: Record<string, { pois: Poi[] }> = existsSync(poiFile) ? JSON.parse(readFileSync(poiFile, "utf8")).buildings : {};

const named: Record<string, { lng: number; lat: number; names: [string, string][] }> = {};
const marks: [number, number][] = [];
const st = { 工場の敷地: nSites, 名前のない工場の建物: 0, 敷地の名前を付けた: 0, 近くの地点の名前を付けた: 0, 施設の名前で分かる: 0, 名前なし: 0 };
await lines(join(DIR, "factory-buildings.jsonl"), (b: { cid: string; lng: number; lat: number }) => {
  st.名前のない工場の建物++;
  if (poiLabel(poi[b.cid]?.pois)?.asName) {
    st.施設の名前で分かる++;
    return;
  }
  const cands = (grid.get(`${Math.floor(b.lng / CELL)}_${Math.floor(b.lat / CELL)}`) ?? []).filter(
    (s) => b.lng >= s.bbox[0] && b.lng <= s.bbox[2] && b.lat >= s.bbox[1] && b.lat <= s.bbox[3] && s.rings.some((r) => inRing(b.lng, b.lat, r)),
  );
  const site = cands.sort((a, c) => a.area - c.area)[0];
  if (site) {
    named[b.cid] = { lng: b.lng, lat: b.lat, names: [[site.name, "name:工場の敷地（OSM）"]] };
    st.敷地の名前を付けた++;
  } else {
    const p = nearestPoi(b.lng, b.lat);
    if (p) {
      named[b.cid] = { lng: b.lng, lat: b.lat, names: [[p, `name:近くの会社・工場の地点（OSM・${POI_RADIUS_M}m以内の推定）`]] };
      st.近くの地点の名前を付けた++;
    } else {
      marks.push([b.lng, b.lat]);
      st.名前なし++;
    }
  }
});
writeFileSync(join(ROOT, "data/ingest/osm/factory-names.json"), JSON.stringify({ generated_at: new Date().toISOString(), note: "scripts/ingest/factory-names.ts。工場の建物が入っている工場の敷地の名前（ODbL 1.0 © OpenStreetMap contributors）", buildings: named }) + "\n");
writeFileSync(join(ROOT, "data/ingest/osm/factory-marks.json"), JSON.stringify({ generated_at: new Date().toISOString(), note: "名前の分からない工場の建物の位置（地図の🏭）", points: marks }) + "\n");
console.log(st);
