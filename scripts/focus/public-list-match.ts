/**
 * 公開の一覧（厚生局の医療機関一覧・旅館業の許可一覧・福岡市の特定建築物一覧）を地図の建物に当てる
 *   npx tsx scripts/focus/public-list-match.ts <出力.json>
 * 入力は ../re-corp-map-work/opendata の hosp2.json / hotel2.json と、番地の座標 geo-hosp.json
 *
 * 当て方（推測で決めない）
 *  A 名前：番地の近く（約150m以内）に、施設名と建物名が合う建物がある
 *  B 番地：号まで一致した座標が、名前のない建物の形の中に入り、近くに名前の合う建物がない（大きさの下限あり）
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { open } from "node:fs/promises";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { normName } from "../lib/locate";
const W = join(import.meta.dirname, "..", "..", "..", "re-corp-map-work");
const D = join(W, "opendata");
const J = (p: string) => JSON.parse(readFileSync(p, "utf8"));
type Item = { t: string; name: string; org: string; pref: string; addr: string; url: string; bld: string; lng?: number | null; lat?: number | null; size?: number | null };
const OPEN = ["kaigo", "wam", "extra", "kokom", "tkom", "extra2", "extra3", "extra4"]; // 緯度経度と法人名が最初から入っている一覧
const BUREAU: [RegExp, string][] = [
  [/北海道/, "https://kouseikyoku.mhlw.go.jp/hokkaido/gyomu/gyomu/hoken_kikan/code_ichiran.html"],
  [/青森|岩手|宮城|秋田|山形|福島/, "https://kouseikyoku.mhlw.go.jp/tohoku/gyomu/gyomu/hoken_kikan/itiran.html"],
  [/茨城|栃木|群馬|埼玉|千葉|東京|神奈川|新潟|山梨|長野/, "https://kouseikyoku.mhlw.go.jp/kantoshinetsu/chousa/shitei.html"],
  [/富山|石川|岐阜|静岡|愛知|三重/, "https://kouseikyoku.mhlw.go.jp/tokaihokuriku/newpage_00287.html"],
  [/福井|滋賀|京都|大阪|兵庫|奈良|和歌山/, "https://kouseikyoku.mhlw.go.jp/kinki/tyousa/shinkishitei.html"],
  [/鳥取|島根|岡山|広島|山口/, "https://kouseikyoku.mhlw.go.jp/chugokushikoku/chousaka/iryoukikanshitei.html"],
  [/徳島|香川|愛媛|高知/, "https://kouseikyoku.mhlw.go.jp/shikoku/gyomu/gyomu/hoken_kikan/shitei/index.html"],
  [/./, "https://kouseikyoku.mhlw.go.jp/kyushu/gyomu/gyomu/hoken_kikan/index_00006.html"],
];
const items: Item[] = [
  ...J(join(D, "hosp2.json")).filter((x: any) => x.op).map((x: any) => ({ t: "病院", name: x.name, org: x.op, pref: x.pref, addr: x.addr, bld: "", size: x.beds, url: BUREAU.find(([re]) => re.test(x.pref))![1] })),
  ...J(join(D, "hotel2.json")).map((x: any) => ({ t: x.t, name: x.name, org: x.op, pref: x.pref, addr: x.addr, bld: x.bld, lng: x.lng, lat: x.lat, size: x.rooms, url: x.url })),
];
const src = process.argv[3] ?? "opendata";
if (src === "hosp") {
  items.length = 0;
  for (const x of J(join(D, "hosp3.json"))) if (x.op && x.lat) items.push({ t: "病院", name: x.name, org: x.op, pref: x.pref, addr: x.addr, bld: "", size: x.beds, lat: x.lat, lng: x.lng, url: BUREAU.find(([re]) => re.test(x.pref))![1] });
}
if (src === "hotel") items.splice(0, items.length, ...items.filter((x) => x.t !== "病院"));
if (OPEN.includes(src)) {
  items.length = 0;
  for (const x of J(join(D, `${src}.json`))) items.push({ url: "https://www.mhlw.go.jp/stf/kaigo-kouhyou_opendata.html", ...x, org: x.org.normalize("NFKC").replace(/\s+/g, " ").trim() });
}
const geo: Record<string, [string, number, number][]> = J(join(D, "geo-hosp.json"));
const key = (x: Item) => {
  const a = x.addr.normalize("NFKC").replace(/\s+/g, "").replace(/[（(].*?[)）]/g, "").split(/[、,]/)[0];
  return (a.startsWith(x.pref) ? a : x.pref + a).slice(0, 60);
};
const KAN: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const kan = (s: string) => s.replace(/([一二三四五六七八九]?)(十?)([一二三四五六七八九]?)(?=丁目)/g, (m, a, t, b) => (m ? String(t ? (a ? KAN[a] : 1) * 10 + (b ? KAN[b] : 0) : KAN[a || b]) : ""));
const nums = (s: string) => (kan(s.normalize("NFKC")).match(/\d+/g) ?? []).map(Number);
/** 号・枝番まで合っているか（full）、番地までか（ban）、それ未満か */
function level(q: string, title: string) {
  const a = nums(q), b = nums(title);
  if (b.length === 0) return "none";
  if (!b.every((n, i) => n === a[i])) return "none";
  if (a.length === b.length && a.length >= 2) return "full";
  return b.length >= a.length - 1 ? "ban" : "none";
}
const LEGAL = /(?:独立行政法人|地方独立行政法人|国立大学法人|公立大学法人|学校法人|社会福祉法人|公益財団法人|一般財団法人|公益社団法人|一般社団法人|宗教法人|社会医療法人|特定医療法人|医療法人|社会医療法人財団|社団|財団|株式会社|有限会社|合同会社)/g;
const KIND = /(?:地域密着型|小規模|介護付き?|住宅型)?(?:特別養護老人ホーム|介護老人保健施設|介護老人福祉施設|老人保健施設|有料老人ホーム|障害者支援施設|軽費老人ホーム|介護医療院|グループホーム|サービス付き高齢者向け住宅|ケアハウス|養護老人ホーム)/g;
const core = (s: string) => normName(s.normalize("NFKC").replace(LEGAL, " ").replace(KIND, " ")).replace(/[〈〉<>＆&]/g, "");
/** 施設名の最後のかたまり（「医療法人社団 功和会 佐久間病院」→「佐久間病院」） */
const tail = (s: string) => { const p = s.normalize("NFKC").trim().split(/\s+/); return normName(p[p.length - 1]); };
const GENERIC = /^(体育館|公民館|図書館|市役所|支所|庁舎|会館|小学校|中学校|市民会館|中央公民館|中央図書館|市民センター|第?[一二三四五六七八九十\d]+(?:小|中)学校|中央病院|市民病院|市立病院|総合病院|病院|本館|新館|別館|東館|西館|南館|北館|外来棟|病棟|ホテル|旅館|[a-z\d]*号?[館棟]|クリニック|リハビリテーション病院|第一病院|記念病院|医療センター|共同病院|協立病院)$/;
function nameHit(x: Item, b: string | null) {
  if (!b) return false;
  const n = normName(b), full = core(x.name), t = tail(x.name);
  if (n.length < 3 || GENERIC.test(n)) return false;
  if (full.length < 2 || core(b).length < 2) return n === normName(x.name);
  const nc = core(b);
  if (nc === full || n === t) return true;
  const [s, l] = nc.length < full.length ? [nc, full] : [full, nc];
  if (s.length >= 4 && !GENERIC.test(s) && l.includes(s) && s.length / l.length >= 0.5) return true;
  if (x.t === "病院" && t.length >= 4 && !GENERIC.test(t) && /病院|センター/.test(t) && nc.includes(t)) return true;
  return false;
}
// ---- 建物の形：1タイルを1回だけ読む（items をタイル順に並べて回す） ----
const fh = await open(join(W, "out/japan-buildings.pmtiles"), "r");
const pm = new PMTiles({ getKey: () => "japan", getBytes: async (o: number, l: number) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) as ArrayBuffer }; } });
type Shape = { cid: string; name: string | null; building: string | null; levels: number | null; height: number | null; cx: number; cy: number; rings: { x: number; y: number }[][]; box: [number, number, number, number]; m2: number };
const N = 2 ** 14;
/** 建物の真ん中の経度・緯度 */
const mid = (x: number, y: number, b: number[], E: number) => ({ cx: ((x + (b[0] + b[2]) / 2 / E) / N) * 360 - 180, cy: (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + (b[1] + b[3]) / 2 / E)) / N))) * 180) / Math.PI });
const cache = new Map<string, Promise<Shape[]>>();
const load = async (x: number, y: number): Promise<Shape[]> => {
  const r = await pm.getZxy(14, x, y);
  const L = r ? new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building : null;
  if (!L) return [];
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / N)));
  const u = (40075016.686 * Math.cos(lat)) / N / L.extent;
  const out: Shape[] = [];
  for (let i = 0; i < L.length; i++) {
    const f = L.feature(i), rings = f.loadGeometry(), q = f.properties;
    let a = 0; const box: Shape["box"] = [1e9, 1e9, -1e9, -1e9];
    for (const g of rings) for (let k = 0, j = g.length - 1; k < g.length; j = k++) {
      a += g[j].x * g[k].y - g[k].x * g[j].y;
      box[0] = Math.min(box[0], g[k].x); box[1] = Math.min(box[1], g[k].y); box[2] = Math.max(box[2], g[k].x); box[3] = Math.max(box[3], g[k].y);
    }
    out.push({ cid: String(q.cid), name: (q.name as string) ?? null, building: typeof q.building === "string" ? q.building : null, levels: typeof q.levels === "number" ? q.levels : null, height: typeof q.height === "number" ? q.height : null, ...mid(x, y, box, L.extent), rings, box, m2: (Math.abs(a) / 2) * u * u });
  }
  return out;
};
const fxy = (lng: number, lat: number) => { const r = (lat * Math.PI) / 180; return [((lng + 180) / 360) * N, ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * N]; };
const tiles = {
  async near(lng: number, lat: number, r: number) {
    const [fx, fy] = fxy(lng, lat), tx = Math.floor(fx), ty = Math.floor(fy), E = 4096;
    const out = new Map<string, Shape & { d: number }>();
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const px = (fx - tx - dx) * E, py = (fy - ty - dy) * E;
      if (px < -r || py < -r || px > E + r || py > E + r) continue; // 半径の外のタイルは読まない
      const k = `${tx + dx}/${ty + dy}`;
      if (!cache.has(k)) { if (cache.size > 60) cache.delete(cache.keys().next().value!); cache.set(k, load(tx + dx, ty + dy)); }
      for (const b of await cache.get(k)!) {
        if (px < b.box[0] - r || px > b.box[2] + r || py < b.box[1] - r || py > b.box[3] + r) continue;
        let inside = false, d = Infinity;
        for (const g of b.rings) for (let i = 0, j = g.length - 1; i < g.length; j = i++) {
          const A = g[i], B = g[j];
          if (A.y > py !== B.y > py && px < ((B.x - A.x) * (py - A.y)) / (B.y - A.y) + A.x) inside = !inside;
          d = Math.min(d, Math.hypot(A.x - px, A.y - py));
        }
        if (inside) d = 0;
        if (d > r) continue;
        const c = out.get(b.cid);
        if (!c || d < c.d) out.set(b.cid, { ...b, d, m2: Math.max(b.m2, c?.m2 ?? 0) });
      }
    }
    return [...out.values()].sort((a, b) => a.d - b.d);
  },
  close: () => fh.close(),
};
// 並列で回すとき：PART=1/3 のように分ける（経度の順に分けるので、同じタイルは同じ組に入る）
const at = (x: Item): [number, number] | null => (x.lng && x.lat ? [x.lng, x.lat] : geo[key(x)]?.[0] ? [geo[key(x)][0][1], geo[key(x)][0][2]] : null);
const tk = new Map(items.map((x) => { const p = at(x); if (!p) return [x, ""] as const; const [a, b] = fxy(p[0], p[1]); return [x, `${Math.floor(a)}/${Math.floor(b)}`] as const; }));
items.sort((a, b) => (tk.get(a)! < tk.get(b)! ? -1 : tk.get(a)! > tk.get(b)! ? 1 : 0));
if (process.env.PART) { const [i, n] = process.env.PART.split("/").map(Number); items.splice(0, items.length, ...items.slice(Math.floor(((i - 1) * items.length) / n), Math.floor((i * items.length) / n))); }
const cnt: Record<string, number> = {};
const inc = (k: string) => (cnt[k] = (cnt[k] ?? 0) + 1);
const A: any[] = [], B: any[] = [];
/** 点が建物の外のとき：一番近い建物・2番目までの距離（m） */
const M = 0.49; // z14 のタイル座標1つは、日本の真ん中あたりで約0.49m
const out1 = (near: { cid: string; d: number; m2: number; name: string | null; building: string | null }[]) => ({ ncid: near[0].cid, nd: Math.round(near[0].d * M), nm2: Math.round(near[0].m2), nname: near[0].name, nb: near[0].building, nd2: Math.round((near[1]?.d ?? 999) * M), nbig: Math.round(Math.max(...near.filter((b) => b.d < 100).map((b) => b.m2))) });
for (const x of items) {
  const g = geo[key(x)];
  let p: [number, number] | null = null, lv = "none";
  if (x.lng && x.lat && x.lng > 122 && x.lat > 24) { p = [x.lng, x.lat]; lv = OPEN.includes(src) || src === "hosp" ? "full" : "ban"; }
  else if (g?.[0]) { lv = level(key(x), g[0][0]); p = [g[0][1], g[0][2]]; }
  else if (!g) { inc(x.t + ":座標まだ"); continue; }
  if (!p || lv === "none") { inc(x.t + ":番地まで出ない"); continue; }
  const near = await tiles.near(p[0], p[1], 250);
  if (process.env.DUMP) { B.push({ ...x, lv, p, near: near.slice(0, Math.max(8, Number(process.env.DUMP))).map((b) => [b.cid, +(b.d * M).toFixed(1), Math.round(b.m2), b.name, b.building, b.levels, b.height, +b.cx.toFixed(6), +b.cy.toFixed(6)]) }); continue; }
  const hit = near.filter((b) => nameHit(x, b.name));
  if (hit.length) {
    // 同じ施設の棟が複数あるときは、施設名そのものの建物を選ぶ。なければ一番近いもの
    const best = hit.find((b) => normName(b.name!) === tail(x.name) || core(b.name!) === core(x.name)) ?? hit[0];
    inc(x.t + ":名前で一致"); A.push({ ...x, cid: best.cid, bname: best.name, d: Math.round(best.d * 0.5), hits: hit.map((h) => h.cid), lv, p, m2: Math.round(best.m2), ...(near[0].d > 0 ? out1(near) : {}), in: near[0]?.d === 0 ? near[0].cid : null, inm2: near[0]?.d === 0 ? Math.round(near[0].m2) : 0, big: Math.round(Math.max(...near.filter((b) => b.d < 100).map((b) => b.m2), 0)) });
    continue;
  }
  const inside = near[0]?.d === 0 ? near[0] : null;
  if (lv !== "full") { inc(x.t + ":番地まで・名前合わず"); continue; }
  if (!inside) { inc(x.t + ":建物の外"); if (near.length && !near[0].name) B.push({ ...x, cid: near[0].cid, bname: null, how: "外", ...out1(near), p }); continue; }
  if (inside.name) { inc(x.t + ":別の名前の建物"); B.push({ ...x, cid: inside.cid, bname: inside.name, how: "別名", p }); continue; }
  inc(x.t + ":番地だけで一致"); B.push({ ...x, cid: inside.cid, bname: null, how: "番地", m2: Math.round(inside.m2), big: Math.round(Math.max(...near.filter((b) => b.d < 100).map((b) => b.m2), 0)), building: inside.building, levels: inside.levels, height: inside.height, p });
}
await tiles.close();
writeFileSync(process.argv[2], JSON.stringify({ A, B }));
console.table(cnt);
