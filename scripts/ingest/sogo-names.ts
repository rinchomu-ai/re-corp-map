/**
 * 東京都の総合設計の許可実績一覧（都市整備局）から、地図に名前のない建物に呼び名を付ける（関係は作らない）
 *   npx tsx scripts/ingest/sogo-names.ts <一覧の HTML を置いたフォルダ（list_sogo01〜16）>
 *   一覧：https://www.toshiseibi.metro.tokyo.lg.jp/basic/keikaku/list_sogo01 〜 list_sogo16（796件）
 *
 * - 位置（住所）を国土地理院の住所検索で座標にし（1秒間隔・キャッシュ）、その点を含む建物の形（名前のないもの）に付ける
 * - 住所が地番のこともあるので、建物の高さか階数が一覧と合うもの（階数±2、高さ±15%または±5m）だけ使う。地図に高さも階数もない建物には付けない
 * - 名称は許可されたときのもの（今の名前と違うことがある）。画面では「東京都の総合設計（許可時の名称）の名前を位置から推定」と出す
 * 出力: data/ingest/osm/sogo-names.json  { cid: { lng, lat, names: [[名前, "name:東京都の総合設計（許可時の名称）"]] } }（extra-names.ts が合わせる）
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TileLocator } from "../lib/locate";

const dir = process.argv[2];
if (!dir) throw new Error("使い方: npx tsx scripts/ingest/sogo-names.ts <HTMLのフォルダ>");
const ROOT = join(import.meta.dirname, "..", "..");
const CACHE = join(process.env.TEMP ?? "/tmp", "condo-navi-cache");
mkdirSync(CACHE, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cell = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

type Row = { name: string; addr: string; use: string; height: number; floors: number; year: string };
const rows: Row[] = [];
for (const f of readdirSync(dir).filter((x) => /^s\d+\.html$/.test(x)).sort()) {
  const html = readFileSync(join(dir, f), "utf8");
  for (const tr of html.match(/<tr[\s\S]*?<\/tr>/g) ?? []) {
    const c = (tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/g) ?? []).map(cell);
    if (c.length < 12 || !/^\d+$/.test(c[0])) continue;
    // 列：通番・年度・番号・名称・位置・用途・敷地面積・建築面積・延べ面積・駐車場等面積・高さ・階数（地上・地下）…
    const floors = Number((c[11].match(/^\d+/) ?? [])[0] ?? 0);
    rows.push({ year: c[1], name: c[3], addr: c[4], use: c[5], height: Number(c[10].replace(/,/g, "")) || 0, floors });
  }
}
console.error(`一覧 ${rows.length}件`);

async function geocode(addr: string): Promise<[number, number] | null> {
  const q = ("東京都" + addr.replace(/^東京都/, "")).replace(/(外|他|ほか)[0-9０-９]*筆.*$/, "").replace(/[、,].*$/, "");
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
    return JSON.parse(t || "[]")[0]?.geometry?.coordinates ?? null;
  } catch {
    return null;
  }
}

const tiles = await TileLocator.open(join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles"));
const out: Record<string, { lng: number; lat: number; names: [string, string][] }> = {};
let noPt = 0, outside = 0, named = 0, noSize = 0, mismatch = 0;
for (const r of rows) {
  const pt = await geocode(r.addr);
  if (!pt) { noPt++; continue; }
  const t = await tiles.at(pt[0], pt[1], 0);
  if (!t?.exact || !t.cid) { outside++; continue; }
  if (t.name) { named++; continue; }
  const lv = t.levels ?? null, h = (t as { height?: number | null }).height ?? null;
  if (lv == null && h == null) { noSize++; continue; }
  const okLv = lv != null && r.floors > 0 && Math.abs(lv - r.floors) <= 2;
  const okH = h != null && r.height > 0 && Math.abs(h - r.height) <= Math.max(5, r.height * 0.15);
  if (!okLv && !okH) { mismatch++; continue; }
  out[t.cid] ??= { lng: pt[0], lat: pt[1], names: [[r.name.replace(/^[（(]仮称[)）]\s*/, "").replace(/(新築|増築|改築)?(工事|計画)+$/, ""), "name:東京都の総合設計（許可時の名称）"]] };
}
await tiles.close();
writeFileSync(join(ROOT, "data/ingest/osm/sogo-names.json"), JSON.stringify({ generated_at: new Date().toISOString(), source: "東京都都市整備局 総合設計許可実績一覧", buildings: out }) + "\n");
console.log(`名前を付けた建物 ${Object.keys(out).length}棟（座標にできない ${noPt}・建物の形の外 ${outside}・地図に名前あり ${named}・高さ階数なし ${noSize}・高さ階数が合わない ${mismatch}）`);
