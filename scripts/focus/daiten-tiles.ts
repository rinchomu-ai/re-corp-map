/**
 * 大規模小売店舗立地法の届出一覧（daiten.py fetch で %TEMP%/daiten/stores-<県>.json に保存）を、
 * 全国の建物の形（japan-buildings.pmtiles）に結び付けて data/focus/pending/daiten.json を作る。
 *   npx tsx scripts/focus/daiten-tiles.ts [県キー ...]
 * 住所の座標は daiten.py の geocode.json を使う（なければ daiten.py build で作る）。
 * 住所の点を含む建物にする。店舗名と建物名が近ければ確認、そうでなければ note に「未確認（位置だけで対応）」。
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { TileLocator, nameSimilarity } from "../lib/locate";

const ROOT = join(import.meta.dirname, "..", "..");
const TMP = join(process.env.TEMP ?? "/tmp", "daiten");
const OUT = join(ROOT, "data", "focus", "pending", "daiten.json");
const TILES = join(ROOT, "..", "re-corp-map-work", "out", "japan-buildings.pmtiles");
const geo: Record<string, [number, number] | null> = JSON.parse(readFileSync(join(TMP, "geocode.json"), "utf8"));
const CORP = /株式会社|有限会社|合同会社|合資会社|\(株\)|（株）|㈱|法人|組合|公社|公団|協会|銀行|金庫|信託|生協|農協|機構|センター|市$|町$|村$|県$|都$|商店街|振興会|ホールディングス|不動産|リート|投資/;
function cleanOwner(s: string) {
  let t = (s ?? "").normalize("NFKC").replace("(株)", "株式会社").replace("(有)", "有限会社");
  t = t.split(/[\n、,／/]| 他/)[0].trim().replace(/\s+/g, "").replace(/^(代表取締役|取締役).*/, "");
  return !t || !CORP.test(t) || t.length > 40 ? null : t;
}
const keys = process.argv.slice(2);
const SRC: Record<string, string> = {
  nagano: "https://www.pref.nagano.lg.jp/ritti-it/sangyo/shokogyo/keiei/kouryu/ritchiho/documents/ichiran.xls",
  ibaraki: "https://www.pref.ibaraki.jp/shokorodo/chusho/shogyo/daiten/documents/hp-todokedeitiran.xlsx",
};
(async () => {
  const tiles = await TileLocator.open(TILES);
  const res: Record<string, any> = {};
  for (const k of keys) {
    const d = JSON.parse(readFileSync(join(TMP, `stores-${k}.json`), "utf8"));
    let ok = 0, conf = 0, geocoded = 0;
    for (const s of d.stores) {
      const own = cleanOwner(s.owner);
      if (!own) continue;
      let a: string = s.addr.startsWith(d.pref) ? s.addr : d.pref + s.addr;
      a = a.split(/[（(]/)[0];
      const c = geo[a];
      if (!c) continue;
      geocoded++;
      const b = await tiles.at(c[0], c[1], 0);
      if (!b || !b.exact) continue;
      const sure = nameSimilarity(s.name, b.name) >= 0.6;
      const ym = (s.date ?? "").normalize("NFKC");
      const base = `大規模小売店舗立地法の建物設置者（届出時点${ym ? "・" + ym : ""}）。届出の店舗名: ${s.name}`;
      const e = (res[b.cid] ??= { name: b.name ?? s.name, relations: [], unknown: [] });
      if (e.relations.some((r: any) => r.company === own)) continue;
      e.relations.push({ role: "owner", company: own, source_url: SRC[k] ?? "", note: sure ? base : "未確認（位置だけで対応）。" + base });
      ok++; if (sure) conf++;
    }
    console.log(k, "一覧", d.stores.length, "住所取得", geocoded, "結び付き", ok, "うち確認", conf);
  }
  mkdirSync(join(ROOT, "data", "focus", "pending"), { recursive: true });
  writeFileSync(OUT, JSON.stringify(res, null, 1));
  console.log("建物", Object.keys(res).length);
  await tiles.close();
})();
