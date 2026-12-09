/**
 * 東京建物の賃貸オフィスサイト（tatemono-office.com）の全物件（約90件）を取り、
 * 所在地を座標にして地図の建物（全国建物タイル）に当て、設計・施工・東京建物（運営・未確認）の関係を出す
 *   node scripts/focus/office-tatemono.mjs <出力.json> [キャッシュdir]
 * 出力は merge-research.mjs に渡せる形。robots.txt は /wp/wp-admin/ のみ禁止。1.5秒あけて取る
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = join(import.meta.dirname, "..", "..");
const [outPath, cacheArg] = process.argv.slice(2);
const CACHE = cacheArg ?? join(process.env.TEMP ?? "/tmp", "tatemono-office");
mkdirSync(CACHE, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = "Mozilla/5.0";
async function get(u, f) {
  const cf = join(CACHE, f);
  if (existsSync(cf)) return readFileSync(cf, "utf8");
  await sleep(1500);
  const t = await (await fetch(u, { headers: { "User-Agent": UA } })).text();
  writeFileSync(cf, t);
  return t;
}
const text = (h) => h.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, "\n").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").split("\n").map((s) => s.trim()).filter(Boolean);
const sm = await get("https://tatemono-office.com/property-sitemap.xml", "sitemap.xml");
const urls = [...new Set([...sm.matchAll(/https:\/\/tatemono-office\.com\/property\/\d+\//g)].map((m) => m[0]))];
console.error("物件ページ", urls.length);
const items = [];
for (const u of urls) {
  const h = await get(u, u.match(/property\/(\d+)/)[1] + ".html");
  const L = text(h);
  const val = (k) => { const i = L.indexOf(k); return i >= 0 ? L[i + 1] : null; };
  const name = (h.match(/<h1 class="overview-title">([^<]*)/)?.[1] ?? "").trim() || null;
  items.push({ url: u, name, addr: val("所在地"), built: val("竣工"), floors: val("規模"), design: val("設計"), build: val("施工") });
}
// 会社名の整え：研究データで3件以上使われている会社名（知っている会社）に当てられたものだけ使う
const known = new Map();
{
  const cnt = new Map();
  for (const bd of Object.values(JSON.parse(readFileSync(join(ROOT, "data/focus/research.json"), "utf8")).buildings))
    for (const r of bd.relations ?? []) cnt.set(r.company, (cnt.get(r.company) ?? 0) + 1);
  for (const [n, c] of cnt) if (c >= 3 && !/[・、／/（）()]|など$|ほか$|共同/.test(n)) { const k = n.normalize("NFKC").replace(/株式会社|s/g, ""); if (k.length >= 3) known.set(k, k); };
}
const resolve = (tok) => {
  let t = tok.normalize("NFKC").replace(/[（(][^）)]*[）)]/g, "").replace(/^(基本|実施|意匠|構造|設備|監理)?設計[:：]?|^(基本|実施)設計[:：]/, "").replace(/株式会社|s/g, "").replace(/(一級建築士事務所|建築士事務所|(東京|大阪|名古屋|東北|北海道|九州|関西|東日本|西日本|関東|横浜|北陸|中部|中国|四国)?(建築|本店|本社|支店|支社|支社|営業所|事業部|事業所|設計部|本部).*)$/, "").replace(/(他|ほか|等)$/, "");
  if (!t) return null;
  if (known.has(t)) return known.get(t);
  const c = [...known.keys()].filter((k) => k.startsWith(t) && /^(建設|組|工務店|設計|建築|工業|不動産|開発)/.test(k.slice(t.length)) && t.length >= 2);
  return c.length === 1 ? known.get(c[0]) : c.length > 1 ? (known.get(t + "建設") ?? known.get(t + "組") ?? null) : null;
};
const splitCo = (s) => {
  if (!s || /^[-－—―ー]+$/.test(s)) return [];
  const parts = s.normalize("NFKC").replace(/共同企業体|共同事業体|設計共同体|共同体|JV|ジョイントベンチャー/g, "|").replace(/[・/、,，＆&＋+]/g, "|").split("|");
  return [...new Set(parts.map(resolve).filter(Boolean))];
};
// 地図の建物を引く
const { PMTiles } = await import("pmtiles");
const { VectorTile } = await import("@mapbox/vector-tile");
const Pbf = (await import("pbf")).default;
const { open } = await import("node:fs/promises");
const TILE_FILE = process.env.BUILDING_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const fh = await open(TILE_FILE, "r");
const pm = new PMTiles({ getKey: () => TILE_FILE, getBytes: async (offset, length) => { const buf = Buffer.alloc(length); await fh.read(buf, 0, length, offset); return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + length) }; } });
const Z = 14, NT = 2 ** Z, tiles = new Map();
const tileOf = async (x, y) => {
  const k = `${x}/${y}`;
  if (!tiles.has(k)) {
    const r = await pm.getZxy(Z, x, y);
    const L = r ? new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building : null;
    const fs = [];
    if (L) for (let i = 0; i < L.length; i++) { const f = L.feature(i); fs.push({ cid: String(f.properties.cid), name: f.properties.name ?? null, levels: Number(f.properties.levels) || null, rings: f.loadGeometry(), ext: L.extent }); }
    tiles.set(k, fs);
  }
  return tiles.get(k);
};
const inRing = (px, py, ring) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; };
async function buildingAt(lng, lat) {
  const fx = ((lng + 180) / 360) * NT, fy = ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * NT;
  const x = Math.floor(fx), y = Math.floor(fy);
  const fs = await tileOf(x, y);
  if (!fs.length) return null;
  const ext = fs[0].ext, px = (fx - x) * ext, py = (fy - y) * ext;
  const mPer = (40075016 * Math.cos((lat * Math.PI) / 180)) / NT / ext;
  let best = null;
  for (const f of fs) {
    let inside = false, dmin = Infinity;
    for (const ring of f.rings) { if (inRing(px, py, ring)) inside = !inside; for (const p of ring) dmin = Math.min(dmin, Math.hypot(p.x - px, p.y - py)); }
    if (inside) { best = { f, d: 0 }; break; }
    if (!best || dmin < best.d) best = { f, d: dmin };
  }
  if (!best || best.d * mPer > 25) return null;
  return { cid: best.f.cid, name: best.f.name, d: Math.round(best.d * mPer) };
}
const geo = async (q) => {
  await sleep(1000);
  const j = await (await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q.normalize("NFKC").replace(/\s/g, ""))}`)).json();
  return j?.[0]?.geometry.coordinates ?? null;
};
const out = {}; const miss = []; let hit = 0, rel = 0;
for (const it of items) {
  if (!it.addr) { miss.push({ ...it, why: "所在地なし" }); continue; }
  const ll = await geo(it.addr.split(/[（(]/)[0]);
  const b = ll ? await buildingAt(ll[0], ll[1]) : null;
  const nn = (x) => (x ?? "").normalize("NFKC").toLowerCase().replace(/[s・-ー（）()【】]|ビルディング|ビル/g, "");
  const a1 = nn(it.name), b1 = nn(b?.name);
  const nameOk = b && (b.d === 0 || (!b.name && b.d <= 12) || (a1 && b1 && (a1.includes(b1) || b1.includes(a1) || [...a1].some((_, i) => i + 3 <= a1.length && b1.includes(a1.slice(i, i + 3))))));
  if (b && !nameOk) { miss.push({ ...it, why: `名前が合わない（${b.name} ${b.d}m）` }); continue; }
  if (!b) { miss.push({ ...it, why: ll ? "建物なし" : "座標なし" }); continue; }
  hit++;
  const year = Number((it.built ?? "").match(/(\d{4})年/)?.[1]) || undefined;
  const relations = [];
  for (const c of splitCo(it.design)) relations.push({ role: "designer", company: c, source_url: it.url, note: `東京建物の賃貸オフィスサイトの物件概要（設計: ${it.design}）。住所照合で未確認` });
  for (const c of splitCo(it.build)) relations.push({ role: "general_contractor", company: c, source_url: it.url, note: `東京建物の賃貸オフィスサイトの物件概要（施工: ${it.build}）${/共同企業体|JV|・/.test(it.build) ? "。JV" : ""}。住所照合で未確認` });
  relations.push({ role: "operator", company: "東京建物", source_url: it.url, note: "東京建物の賃貸オフィスサイトに掲載（所有・管理の別は未確認）" });
  rel += relations.length;
  out[b.cid] = { name: b.name ?? it.name, relations, ...(year ? { completed_year: year } : {}), _site: it.name, _d: b.d };
}
if (outPath) writeFileSync(outPath, JSON.stringify(out, null, 1));
writeFileSync(join(CACHE, "miss.json"), JSON.stringify(miss, null, 1));
console.log({ 物件: items.length, 地図に当たった: hit, 関係: rel, 外れ: miss.length });
for (const [c, v] of Object.entries(out)) console.log(c, "|", v._site, "→", v.name, v._d + "m", "|", v.relations.map((r) => r.role[0] + ":" + r.company).join(","));
