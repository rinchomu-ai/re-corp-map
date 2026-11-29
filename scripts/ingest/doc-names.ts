/**
 * 手元の計画書・届出に載っている建物名を、地図に名前のない建物の呼び名にする（関係は作らない）
 *   npx tsx scripts/ingest/doc-names.ts
 *
 * 資料（取得済みのものを使う。ない資料は飛ばす）
 *  - 東京都の建築物環境計画書の公表一覧（%TEMP%/tokyo-kankyo-keikaku-2020.tsv：建物名・所在地。tokyo-kankyo-keikaku.mjs）
 *  - 大規模小売店舗立地法の届出一覧（%TEMP%/daiten/stores-*.json：店舗名・所在地。daiten.py）
 *  - J-REIT の取得のお知らせ（%TEMP%/office-reit/parsed.json・geo.json：物件名・所在地。office-reit.py）
 * 所在地を国土地理院の住所検索で座標にし（キャッシュ・1秒間隔）、その点を含む名前のない建物に付ける。
 * J-REIT・大店立地の所在地は地番のことが多く、隣の建物に当たりやすい（効率的な調べ方.md 3章）ので、
 * 1棟に別々の名前が2つ以上当たった建物は使わない。名前の「（仮称）」「新築工事」「計画」などは外す。
 * 出力: data/ingest/osm/doc-names.json  { cid: { lng, lat, names: [[名前, "name:<資料名>"]] } }（extra-names.ts が合わせる）
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "..", "..");
const TEMP = process.env.TEMP ?? "/tmp";
const CACHE = join(TEMP, "condo-navi-cache");
mkdirSync(CACHE, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clean = (s: string) =>
  s.normalize("NFKC").replace(/[（(]仮称[)）]\s*/g, "").replace(/[（(](追加取得|準共有持分[^)）]*|底地)[)）]/g, "").replace(/(新築|増築|改築)?(工事|計画)+$/g, "").replace(/\s+/g, " ").trim();
const norm = (s: string) => s.normalize("NFKC").replace(/[\s・･\-ー－()（）]/g, "").toLowerCase();

type Doc = { name: string; addr: string; src: string; pt?: [number, number] };
const docs: Doc[] = [];
// 1. 東京都の建築物環境計画書
const kankyo = join(TEMP, "tokyo-kankyo-keikaku-2020.tsv");
if (existsSync(kankyo))
  for (const l of readFileSync(kankyo, "utf8").split(/\r?\n/).slice(1)) {
    const c = l.split("\t");
    if (/^\d+$/.test(c[0] ?? "") && c[3] && c[4]) docs.push({ name: c[3], addr: "東京都" + c[4], src: "東京都の建築物環境計画書" });
  }
// 2. 大店立地
const DT = join(TEMP, "daiten");
if (existsSync(DT))
  for (const f of readdirSync(DT).filter((x) => /^stores-.+\.json$/.test(x))) {
    const j = JSON.parse(readFileSync(join(DT, f), "utf8"));
    for (const s of j.stores ?? []) if (s.name && s.addr) docs.push({ name: s.name, addr: (s.addr.startsWith(j.pref) ? "" : j.pref) + s.addr, src: "大規模小売店舗立地法の届出" });
  }
// 3. J-REIT
const RW = join(TEMP, "office-reit");
if (existsSync(join(RW, "parsed.json"))) {
  const geo: Record<string, [number, number]> = existsSync(join(RW, "geo.json")) ? JSON.parse(readFileSync(join(RW, "geo.json"), "utf8")) : {};
  for (const d of JSON.parse(readFileSync(join(RW, "parsed.json"), "utf8")))
    if (d.kind === "取得" && d.property && d.addr) {
      const a = d.addr.normalize("NFKC").replace(/\s+/g, "");
      const g = geo[a] ?? geo[d.addr];
      docs.push({ name: d.property, addr: d.addr, src: "J-REITの取得のお知らせ", pt: g ? [g[0], g[1]] : undefined });
    }
}
console.error(`資料の建物 ${docs.length}件`);

async function geocode(addr: string): Promise<[number, number] | null> {
  const q = addr.normalize("NFKC").replace(/\s+/g, "").replace(/(外|他|ほか)[0-9]*筆.*$/, "").replace(/[、,].*$/, "").replace(/\(.*$/, "");
  const u = `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`;
  const enc = encodeURIComponent(u);
  const file = join(CACHE, enc.length <= 180 ? enc : "h_" + createHash("sha1").update(u).digest("hex"));
  let t = "";
  if (existsSync(file)) t = readFileSync(file, "utf8");
  else {
    await sleep(1000);
    try {
      t = await (await fetch(u, { headers: { "User-Agent": "re-corp-map-research/0.1" }, signal: AbortSignal.timeout(15000) })).text();
      writeFileSync(file, t);
    } catch {
      return null;
    }
  }
  try {
    const g = JSON.parse(t || "[]")[0];
    // 番地まで当たらず丁目・町の代表点になったものは使わない
    const title = String(g?.properties?.title ?? "").normalize("NFKC");
    if (!/\d/.test(title.replace(/^.*(丁目|町|村)/, ""))) return null;
    return g?.geometry?.coordinates ?? null;
  } catch {
    return null;
  }
}

const tiles = await TileLocator.open(join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles"));
const cand = new Map<string, { lng: number; lat: number; names: Map<string, string> }>();
let i = 0;
for (const d of docs) {
  if (++i % 500 === 0) console.error(`処理 ${i}/${docs.length}・候補 ${cand.size}`);
  const name = clean(d.name);
  if (name.length < 2) continue;
  const pt = d.pt ?? (await geocode(d.addr));
  if (!pt) continue;
  const t = await tiles.at(pt[0], pt[1], 0);
  if (!t?.exact || !t.cid || t.name) continue;
  const e = cand.get(t.cid) ?? cand.set(t.cid, { lng: pt[0], lat: pt[1], names: new Map() }).get(t.cid)!;
  if (![...e.names.keys()].some((n) => norm(n) === norm(name))) e.names.set(name, d.src);
}
await tiles.close();
const out: Record<string, { lng: number; lat: number; names: [string, string][] }> = {};
const by: Record<string, number> = {};
let multi = 0;
for (const [cid, e] of cand) {
  if (e.names.size !== 1) { multi++; continue; }
  const [[n, src]] = [...e.names];
  out[cid] = { lng: e.lng, lat: e.lat, names: [[n, `name:${src}`]] };
  by[src] = (by[src] ?? 0) + 1;
}
writeFileSync(join(ROOT, "data/ingest/osm/doc-names.json"), JSON.stringify({ generated_at: new Date().toISOString(), buildings: out }) + "\n");
console.log(`名前を付けた建物 ${Object.keys(out).length}棟 ${JSON.stringify(by)}（別々の名前が重なって使わなかった ${multi}棟）`);
