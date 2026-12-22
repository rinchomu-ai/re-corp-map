/**
 * 地図に名前のない建物に、本店の住所に書かれたビル名を付ける（国税庁 法人番号公表データ。呼び名だけ・関係は作らない）
 *   npx tsx scripts/ingest/houjin-names.ts <全件CSV…> [--count] [--sample=N] [--check]
 *
 * 1. 閉鎖していない最新の行の所在地から「番地・号まで」と「その後ろのビル名・階」を分ける（scripts/focus/houjin-tenants.mjs と同じ取り出し方）
 * 2. 住所（番地・号まで）ごとにビル名を数える。1つの住所に別のビル名が並ぶときは、会社数が2番目の2倍以上あるものだけ
 * 3. 国土地理院の住所検索で「号」まで当たった住所だけ使う（「番」止まりは街区の真ん中なので使わない）。キャッシュあり
 * 4. 号の点（ふつう建物の入口の前）から壁までの距離が一番近い建物を選ぶ。12m以内、2番目の建物より3m以上近いこと、
 *    会社の住所に書かれた階（「5F」など）以上の階数があること（階数が分かる建物だけ）
 * 5. --check：地図に名前のある建物では、選んだ建物の名前が住所のビル名と合うかで当たりの割合を出す
 * 出力: data/ingest/osm/houjin-names.json  { buildings: { cid: { lng, lat, names: [[ビル名, "name:法人の本店所在地"]], n } } }
 * 出典: 国税庁法人番号公表サイト（https://www.houjin-bangou.nta.go.jp/）のデータを加工して作成
 */
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile, type VectorTileLayer } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { isTappableCandidate } from "../../src/domain/candidateRules";

const ROOT = join(import.meta.dirname, "..", "..");
const WORK = join(ROOT, "../re-corp-map-work/houjin-names");
mkdirSync(WORK, { recursive: true });
const GEO = process.env.GEO_FILE ?? join(WORK, "geocode.json");
const args = process.argv.slice(2);
const files = args.filter((a) => !a.startsWith("--"));
const COUNT = args.includes("--count"), CHECK = args.includes("--check");
const SAMPLE = Number(args.find((a) => a.startsWith("--sample="))?.split("=")[1] ?? 0);
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");

const norm = (s: string) => (s ?? "").normalize("NFKC").replace(/[\s・･,、.．]/g, "").toLowerCase();
const key = (s: string) => norm(s).replace(/ビルディング$/, "ビル").replace(/bldg$|building$/, "ビル");
const parse = (l: string) => {
  const o: string[] = [];
  let cur = "", q = false;
  for (const ch of l) {
    if (q) ch === '"' ? (q = false) : (cur += ch);
    else if (ch === '"') q = true;
    else if (ch === ",") o.push(cur), (cur = "");
    else cur += ch;
  }
  o.push(cur);
  return o;
};
const SPLIT = /^(.*?\d+(?:(?:丁目|番地?|号|の|[-ー−‐－])\d+)*(?:番地?|号)?)(\D.*)$/;
const ROOM = /(?:[\s(（].*|第?地?下?\d+(?:階|f|F)|[bB]\d+(?:F|階)?|\d+(?:号室?|号館|室)|[-ー−‐－]?\d+[a-zA-Z]?|[a-zA-Z]-?\d+|内|階|号室|号|室|\d+)$/;
function bldgName(street: string) {
  const s = street.normalize("NFKC");
  const m = SPLIT.exec(s);
  if (!m) return null;
  let t = m[2].replace(/^[\s、,]+/, "");
  const fm = /(\d+)\s*(?:階|F|f)(?!\w)/.exec(t);
  if (/(株式会社|有限会社|合同会社|方|気付|内)$/.test(t.replace(/[\s(（].*$/, ""))) return null;
  for (let i = 0; i < 6; i++) {
    const n = t.replace(ROOM, "").trim();
    if (n === t) break;
    t = n;
  }
  // 部屋番号だけ・階だけ・ありふれた言葉は使わない
  if (t.length < 3 || /^(ビル|ビルディング|マンション|アパート|ハイツ|コーポ|本館|別館|新館|地下|[a-z\d-]+)$/i.test(t)) return null;
  return { head: m[1], name: t, floor: fm ? Number(fm[1]) : 0 };
}

// 1. 住所ごとのビル名
type G = { addr: string; names: Map<string, { name: string; n: number; floor: number }> };
const groups = new Map<string, G>();
let live = 0, withName = 0;
for (const f of files) {
  const rl = createInterface({ input: createReadStream(f, "utf8"), crlfDelay: Infinity });
  for await (const l of rl) {
    const c = parse(l);
    if (c[18] || c[23] !== "1") continue;
    live++;
    const b = bldgName(c[11]);
    if (!b) continue;
    withName++;
    const addr = (c[9] + c[10] + b.head).normalize("NFKC");
    const g = groups.get(addr) ?? groups.set(addr, { addr, names: new Map() }).get(addr)!;
    const k = key(b.name);
    const e = g.names.get(k) ?? g.names.set(k, { name: b.name, n: 0, floor: 0 }).get(k)!;
    e.n++;
    e.floor = Math.max(e.floor, b.floor);
  }
}
const picked: { addr: string; name: string; k: string; n: number; floor: number }[] = [];
for (const g of groups.values()) {
  const s = [...g.names.entries()].sort((a, b) => b[1].n - a[1].n);
  if (s.length > 1 && s[0][1].n < 2 * s[1][1].n) continue;
  picked.push({ addr: g.addr, name: s[0][1].name, k: s[0][0], n: s[0][1].n, floor: s[0][1].floor });
}
console.log({ 法人: live, 住所にビル名: withName, 住所: groups.size, ビル名が1つに決まる住所: picked.length });
if (COUNT) {
  const by: Record<string, number> = {};
  for (const p of picked) { const k = /^(東京都|北海道|京都府|大阪府|.{2,3}県)/.exec(p.addr)?.[1] ?? "?"; by[k] = (by[k] ?? 0) + 1; }
  console.log(JSON.stringify(Object.entries(by).sort((a, b) => b[1] - a[1])));
  process.exit(0);
}
// PICKED=出力先 なら、住所とビル名の組だけを書いて終わる（scripts/ingest/houjin-match.ts が読む）
if (process.env.PICKED) {
  writeFileSync(process.env.PICKED, JSON.stringify(picked));
  process.exit(0);
}
// PREFS=東京都 なら、その都道府県の住所だけ（複数はカンマ区切り）。SKIP=東京都 なら、その都道府県を除く
const PREFS = process.env.PREFS?.split(","), SKIP = process.env.SKIP?.split(",");
if (PREFS || SKIP) {
  const keep = picked.filter((p) => (!PREFS || PREFS.some((x) => p.addr.startsWith(x))) && !SKIP?.some((x) => p.addr.startsWith(x)));
  picked.length = 0;
  for (const k of keep) picked.push(k);
  console.log("対象の住所", picked.length);
}

// 2. 住所検索（号まで当たったものだけ使う）
const geo: Record<string, [number, number, string] | null> = existsSync(GEO) ? JSON.parse(readFileSync(GEO, "utf8")) : {};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let todo = picked;
if (SAMPLE) {
  // 決まった並びで間引く（毎回同じ住所を試す）
  const step = Math.max(1, Math.floor(picked.length / SAMPLE));
  todo = picked.filter((_, i) => i % step === 0).slice(0, SAMPLE);
}
const ask = todo.map((p) => p.addr).filter((a) => !(a in geo));
console.log("住所検索", ask.length);
async function one(a: string) {
  for (let t = 0; t < 4; t++) {
    try {
      const r = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(a)}`, { signal: AbortSignal.timeout(20_000) });
      const j = (await r.json()) as { geometry: { coordinates: [number, number] }; properties: { title: string } }[];
      geo[a] = j?.[0] ? [...j[0].geometry.coordinates, j[0].properties.title] as [number, number, string] : null;
      return;
    } catch {
      await sleep(5000 * (t + 1));
    }
  }
}
for (let i = 0; i < ask.length; i += 3) {
  await Promise.all(ask.slice(i, i + 3).map(one));
  await sleep(250);
  if ((i / 3) % 1000 === 999) {
    writeFileSync(GEO, JSON.stringify(geo));
    console.log(" 住所", i + 3, "/", ask.length);
  }
}
writeFileSync(GEO, JSON.stringify(geo));

// 3. 建物の形（z14）
const fh = await open(TILES, "r");
const source: Source = {
  getKey: () => TILES,
  getBytes: async (offset, length) => {
    const buf = Buffer.alloc(length);
    await fh.read(buf, 0, length, offset);
    return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + length) };
  },
};
const pm = new PMTiles(source);
const cache = new Map<string, VectorTileLayer | null>();
async function layer(x: number, y: number) {
  const k = `${x}/${y}`;
  if (!cache.has(k)) {
    if (cache.size > 3000) cache.clear();
    const r = await pm.getZxy(14, x, y);
    cache.set(k, r ? (new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building ?? null) : null);
  }
  return cache.get(k)!;
}
const segD = (px: number, py: number, a: { x: number; y: number }, b: { x: number; y: number }) => {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / L)) : 0;
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
};
type B = { cid: string; name: string | null; levels: number | null; height: number | null; tap: boolean; d: number; lng: number; lat: number };
async function nearby(lng: number, lat: number, rM: number): Promise<B[]> {
  const N = 2 ** 14, fx = ((lng + 180) / 360) * N, fy = ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * N;
  const out = new Map<string, B>();
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      const tx = Math.floor(fx) + dx, ty = Math.floor(fy) + dy;
      const L = await layer(tx, ty);
      if (!L) continue;
      const mPer = (40075016.7 * Math.cos((lat * Math.PI) / 180)) / N / L.extent;
      const px = (fx - tx) * L.extent, py = (fy - ty) * L.extent;
      for (let i = 0; i < L.length; i++) {
        const f = L.feature(i);
        const rings = f.loadGeometry();
        let inside = false, d = Infinity;
        for (const ring of rings)
          for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
            const A = ring[a], Bp = ring[b];
            if (A.y > py !== Bp.y > py && px < ((Bp.x - A.x) * (py - A.y)) / (Bp.y - A.y) + A.x) inside = !inside;
            d = Math.min(d, segD(px, py, A, Bp));
          }
        const dm = inside ? 0 : d * mPer;
        if (dm > rM) continue;
        const p = f.properties as Record<string, unknown>;
        const cid = String(p.cid ?? f.id);
        const tags = { building: typeof p.building === "string" ? p.building : null, name: typeof p.name === "string" ? p.name : null, height: typeof p.height === "number" ? p.height : null, levels: typeof p.levels === "number" ? p.levels : null };
        const r0 = rings[0][0];
        const cur = out.get(cid);
        if (!cur || dm < cur.d)
          out.set(cid, { cid, name: tags.name, levels: tags.levels, height: tags.height, tap: isTappableCandidate(tags), d: dm, lng: ((tx + r0.x / L.extent) / N) * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + r0.y / L.extent)) / N))) * 180) / Math.PI });
      }
    }
  return [...out.values()].sort((a, b) => a.d - b.d);
}

// 4. 当てる（GRID=1 なら、距離・差・会社数の条件ごとの一致率を出すだけ）
const MAXD = Number(process.env.MAXD ?? 12), MARGIN = Number(process.env.MARGIN ?? 3), MINN = Number(process.env.MINN ?? 1);
if (process.env.GRID) {
  const recs: { d1: number; gap: number; n: number; floorOk: boolean; named: boolean; same: boolean; tap: boolean }[] = [];
  for (const p of todo) {
    const g = geo[p.addr];
    if (!g || !/号$/.test(g[2])) continue;
    const [b1, b2] = await nearby(g[0], g[1], 40);
    if (!b1) continue;
    recs.push({ d1: b1.d, gap: b2 ? b2.d - b1.d : 99, n: p.n, floorOk: !(p.floor && b1.levels != null && b1.levels < p.floor), named: !!b1.name, same: !!b1.name && (key(b1.name).includes(p.k) || p.k.includes(key(b1.name))), tap: b1.tap });
  }
  for (const md of [3, 6, 12]) for (const mg of [3, 6, 10]) for (const mn of [1, 2]) {
    const r = recs.filter((x) => x.d1 <= md && x.gap >= mg && x.n >= mn && x.floorOk);
    const nm = r.filter((x) => x.named), ok = nm.filter((x) => x.same).length;
    console.log(`距離≦${md}m 差≧${mg}m 会社≧${mn}: 名前あり${nm.length}件中一致${ok}（${nm.length ? Math.round((100 * ok) / nm.length) : "-"}%） 名前なし・タップ可で付く ${r.filter((x) => !x.named && x.tap).length}件`);
  }
  process.exit(0);
}
const out: Record<string, { lng: number; lat: number; names: [string, string][]; n: number; addr: string }> = {};
const why: Record<string, number> = {};
const no = (k: string) => (why[k] = (why[k] ?? 0) + 1);
let ok = 0, bad = 0;
const badEx: string[] = [];
for (const p of todo) {
  const g = geo[p.addr];
  if (!g) { no("住所が見つからない"); continue; }
  if (!/号$/.test(g[2])) { no("号まで当たらない"); continue; }
  const near = await nearby(g[0], g[1], 30);
  const [b1, b2] = near;
  if (!b1 || b1.d > MAXD) { no("12m以内に建物なし"); continue; }
  if (b2 && b2.d - b1.d < MARGIN) { no("近い建物が2つ"); continue; }
  if (p.n < MINN) { no("会社が少ない"); continue; }
  if (p.floor && b1.levels != null && b1.levels < p.floor) { no("階数が足りない"); continue; }
  if (b1.name) {
    // 地図に名前がある建物：当たりの割合を見るのに使う
    const same = key(b1.name).includes(p.k) || p.k.includes(key(b1.name));
    same ? ok++ : bad++;
    if (!same && badEx.length < 25) badEx.push(`${p.addr} ${p.name} → 地図「${b1.name}」`);
    no("地図に名前あり");
    continue;
  }
  if (!b1.tap) { no("タップできない小さな建物"); continue; }
  const e = out[b1.cid];
  if (e) {
    if (key(e.names[0][0]) !== p.k) { if (p.n > e.n) out[b1.cid] = { lng: b1.lng, lat: b1.lat, names: [[p.name, "name:法人の本店所在地"]], n: p.n, addr: p.addr }; }
    else e.n += p.n;
    continue;
  }
  out[b1.cid] = { lng: b1.lng, lat: b1.lat, names: [[p.name, "name:法人の本店所在地"]], n: p.n, addr: p.addr };
}
console.log({ 試した住所: todo.length, 名前を付けた建物: Object.keys(out).length, 地図に名前ありでの一致: ok, 不一致: bad, 一致率: ok + bad ? +((100 * ok) / (ok + bad)).toFixed(1) : null, 使わなかった理由: why });
if (CHECK) console.log(badEx.join("\n"));
if (!SAMPLE) writeFileSync(process.env.OUT ?? join(ROOT, "data/ingest/osm/houjin-names.json"), JSON.stringify({ generated_at: new Date().toISOString(), source: "国税庁法人番号公表サイト（https://www.houjin-bangou.nta.go.jp/）のデータを加工して作成", buildings: out }) + "\n");
else console.log(Object.entries(out).slice(0, 30).map(([cid, b]) => `${cid} ${b.names[0][0]} (${b.addr}, ${b.n}社)`).join("\n"));
await fh.close();
