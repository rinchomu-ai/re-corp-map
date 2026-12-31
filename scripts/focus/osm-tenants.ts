/**
 * 全国：OSM の店舗・銀行・事務所などの点（ブランド・運営会社付き）を、点を含む地図の建物に結び付け、
 * 「入居（支店・店舗）」の関係（未確認）にする。
 *   npx tsx scripts/focus/osm-tenants.ts [点.jsonl=../re-corp-map-work/out/osm-brand-pois.jsonl]
 *   → data/focus/tenants/osm-tenants.json（publish.ts が「入居」として読む。research.json には入れない：大きくなるため）
 * 2026-12-06 ユーザー指示「テナントも、本店でも支店でも大事だろ」。
 *
 * - 点は scripts/ingest/osm-brand-pois.py の出力（[経度, 緯度, 名前, 種類, brand, brand:wikidata, operator]）
 * - 会社：operator が会社名らしければそれ。なければ brand を下の表で会社名に。銀行・信用金庫などは brand がそのまま会社名
 *   国・都道府県・市区町村などの役所が operator のもの（公共施設）は入居ではないので除く
 * - 建物：点を含む建物だけ（近くの建物には付けない）
 * - ライセンス: ODbL 1.0（© OpenStreetMap contributors）
 */
import { createReadStream, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { TileLocator } from "../lib/locate";
import { BRAND_CO } from "../lib/shop-brands";

const ROOT = join(import.meta.dirname, "..", "..");
const IN = process.argv[2] ?? join(ROOT, "../re-corp-map-work/out/osm-brand-pois.jsonl");
const N = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim();

const COMPANY_LIKE = /(株式会社|有限会社|合同会社|銀行|信用金庫|信用組合|労働金庫|証券|生命|損害保険|ホールディングス|HD$|協同組合|農業協同組合|^JA|日本郵便|郵便局$|コーポレーション|Corporation|Co\.|Inc\.?|Ltd\.?)/i;
const PUBLIC = /^(国|.{1,4}[都道府県]|.{1,6}[市区町村]|.+[市区町村]役所|.+[市区町村]役場|国土交通省|.+省|.+庁|独立行政法人|国立|県立|市立|町立|村立|都立|府立|道立|区立)/;
const FIN = /(銀行|信用金庫|信用組合|労働金庫|証券|生命保険|損害保険|農業協同組合)$/;
const clean = (s: string) => N(s).replace(/^株式会社\s*|\s*株式会社$|^\(株\)|\(株\)$/g, "").trim();

function company(brand: string, op: string): string | null {
  const o = N(op), b = N(brand);
  if (o && PUBLIC.test(o)) return null;
  if (o && COMPANY_LIKE.test(o)) return clean(o);
  if (b && BRAND_CO[b]) return BRAND_CO[b];
  if (b && FIN.test(b)) return b;
  if (o && BRAND_CO[o]) return BRAND_CO[o];
  return null;
}

const tiles = await TileLocator.open(join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles"));
type Rel = { role: "operator"; company: string; source_url: string; note: string };
const add: Record<string, { name: string; lng: number; lat: number; relations: Rel[] }> = {};
let all = 0, co = 0, hit = 0, rel = 0;
const miss = new Map<string, number>();
const rl = createInterface({ input: createReadStream(IN, "utf8"), crlfDelay: Infinity });
for await (const line of rl) {
  if (!line) continue;
  const [lng, lat, name, kind, brand, , op] = JSON.parse(line) as [number, number, string, string, string, string, string];
  all++;
  // 自動販売機・シェアサイクル・ロッカー・駐車場などは入居ではない
  if (/vending_machine|bicycle_rental|parcel_locker|parking|atm|charging_station|post_box|telephone|car_sharing|bicycle_parking|ticket|lottery/.test(kind)) continue;
  const c = company(brand, op);
  if (!c) {
    const k = N(brand || op);
    if (k && !PUBLIC.test(N(op))) miss.set(k, (miss.get(k) ?? 0) + 1);
    continue;
  }
  co++;
  const t = await tiles.at(lng, lat, 0);
  if (!t?.exact || !t.cid) continue;
  hit++;
  const e = (add[t.cid] ??= { name: t.name ?? name, lng, lat, relations: [] });
  if (e.relations.some((r) => r.company === c)) continue;
  e.relations.push({
    role: "operator",
    company: c,
    source_url: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=19/${lat}/${lng}`,
    note: `入居（支店・店舗）：OSM の「${name || brand || op}」（${kind}${brand ? `・ブランド ${brand}` : ""}${op ? `・運営 ${op}` : ""}）の点がこの建物の中にある。未確認`,
  });
  rel++;
}
await tiles.close();
writeFileSync(join(ROOT, "data/focus/tenants/osm-tenants.json"), "{\n" + Object.entries(add).map(([k, x]) => JSON.stringify(k) + ":" + JSON.stringify(x)).join(",\n") + "\n}\n"); // 1棟1行（大きいので詰める）
console.log({ 点: all, 会社が分かる: co, 建物の中: hit, 建物: Object.keys(add).length, 関係: rel, 会社: new Set(Object.values(add).flatMap((b) => b.relations.map((r) => r.company))).size });
console.log("会社が分からないブランドの多い順:", [...miss].sort((a, b) => b[1] - a[1]).slice(0, 60).map((x) => x.join(":")).join(" / "));
