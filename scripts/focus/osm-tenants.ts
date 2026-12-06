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

const ROOT = join(import.meta.dirname, "..", "..");
const IN = process.argv[2] ?? join(ROOT, "../re-corp-map-work/out/osm-brand-pois.jsonl");
const N = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim();

// ブランド → 会社（店の数の多いもの。会社名がブランドと違うものだけ）
const BRAND_CO: Record<string, string> = {
  "セブン-イレブン": "セブン-イレブン・ジャパン",
  "セブンイレブン": "セブン-イレブン・ジャパン",
  "ローソン": "ローソン",
  "ナチュラルローソン": "ローソン",
  "ローソンストア100": "ローソンストア100",
  "ファミリーマート": "ファミリーマート",
  "ミニストップ": "ミニストップ",
  "デイリーヤマザキ": "山崎製パン",
  "セイコーマート": "セコマ",
  "ポプラ": "ポプラ",
  "スリーエフ": "スリーエフ",
  "NewDays": "JR東日本クロスステーション",
  "マクドナルド": "日本マクドナルド",
  "モスバーガー": "モスフードサービス",
  "ケンタッキーフライドチキン": "日本ケンタッキー・フライド・チキン",
  "スターバックス": "スターバックス コーヒー ジャパン",
  "スターバックス コーヒー": "スターバックス コーヒー ジャパン",
  "ドトールコーヒーショップ": "ドトールコーヒー",
  "タリーズコーヒー": "タリーズコーヒージャパン",
  "コメダ珈琲店": "コメダ",
  "すき家": "ゼンショーホールディングス",
  "なか卯": "ゼンショーホールディングス",
  "ココス": "ゼンショーホールディングス",
  "はま寿司": "ゼンショーホールディングス",
  "吉野家": "吉野家ホールディングス",
  "松屋": "松屋フーズ",
  "ガスト": "すかいらーくホールディングス",
  "バーミヤン": "すかいらーくホールディングス",
  "ジョナサン": "すかいらーくホールディングス",
  "サイゼリヤ": "サイゼリヤ",
  "デニーズ": "セブン&アイ・フードシステムズ",
  "ロイヤルホスト": "ロイヤルホールディングス",
  "CoCo壱番屋": "壱番屋",
  "ミスタードーナツ": "ダスキン",
  "サブウェイ": "日本サブウェイ",
  "幸楽苑": "幸楽苑",
  "日高屋": "ハイデイ日高",
  "餃子の王将": "王将フードサービス",
  "丸亀製麺": "トリドールホールディングス",
  "スシロー": "あきんどスシロー",
  "くら寿司": "くら寿司",
  "かっぱ寿司": "カッパ・クリエイト",
  "マツモトキヨシ": "マツモトキヨシ",
  "ウエルシア": "ウエルシア薬局",
  "スギ薬局": "スギ薬局",
  "ツルハドラッグ": "ツルハ",
  "ココカラファイン": "ココカラファイン",
  "サンドラッグ": "サンドラッグ",
  "ダイソー": "大創産業",
  "セリア": "セリア",
  "キャンドゥ": "キャンドゥ",
  "ユニクロ": "ユニクロ",
  "ジーユー": "ジーユー",
  "GU": "ジーユー",
  "無印良品": "良品計画",
  "ニトリ": "ニトリ",
  "しまむら": "しまむら",
  "ヤマダデンキ": "ヤマダデンキ",
  "ビックカメラ": "ビックカメラ",
  "ヨドバシカメラ": "ヨドバシカメラ",
  "ケーズデンキ": "ケーズホールディングス",
  "エディオン": "エディオン",
  "TSUTAYA": "カルチュア・コンビニエンス・クラブ",
  "ブックオフ": "ブックオフコーポレーション",
  "イオン": "イオンリテール",
  "イオンモール": "イオンモール",
  "マックスバリュ": "マックスバリュ",
  "まいばすけっと": "まいばすけっと",
  "イトーヨーカドー": "イトーヨーカ堂",
  "西友": "西友",
  "ライフ": "ライフコーポレーション",
  "業務スーパー": "神戸物産",
  "ドン・キホーテ": "ドン・キホーテ",
  "コナミスポーツクラブ": "コナミスポーツ",
  "カーブス": "カーブスジャパン",
  "エネオス": "ENEOS",
  "ENEOS": "ENEOS",
  "出光": "出光興産",
  "コスモ石油": "コスモ石油マーケティング",
  "東横イン": "東横イン",
  "アパホテル": "アパホテル",
  "ルートイン": "ルートインジャパン",
  "ドーミーイン": "共立メンテナンス",
  "ゆうちょ銀行": "ゆうちょ銀行",
  "日本郵便": "日本郵便",
  "郵便局": "日本郵便",
  "ソフトバンク": "ソフトバンク",
  "ドコモ": "NTTドコモ",
  "docomo": "NTTドコモ",
  "au": "KDDI",
  "タイムズ": "パーク24",
  "オリックスレンタカー": "オリックス自動車",
  "トヨタレンタカー": "トヨタモビリティサービス",
  "ドトール": "ドトールコーヒー",
  "ほっともっと": "プレナス",
  "NTTドコモ": "NTTドコモ",
  "ドコモショップ": "NTTドコモ",
  "7 ELEVEN": "セブン-イレブン・ジャパン",
  "FamilyMart": "ファミリーマート",
  "LAWSON": "ローソン",
  "ウエルシア薬局": "ウエルシア薬局",
  "ホワイト急便": "日本さわやかグループ",
  "コスモ": "コスモ石油マーケティング",
  "アポロステーション": "出光興産",
  "ネオス": "ENEOS",
  "西松屋": "西松屋チェーン",
  "ドミノ": "ドミノ・ピザ ジャパン",
  "バスキン・ロビンス": "B-R サーティワン アイスクリーム",
  "眼鏡市場": "メガネトップ",
  "エニタイムフィットネス": "Fast Fitness Japan",
  "洋服の青山": "青山商事",
  "鳥貴族": "鳥貴族ホールディングス",
  "ワークマン": "ワークマン",
  "牛角": "レインズインターナショナル",
  "セカンドストリート": "ゲオホールディングス",
  "ほっかほっか亭": "ほっかほっか亭総本部",
  "ハードオフ": "ハードオフコーポレーション",
  "クリエイトSD": "クリエイトエス・ディー",
  "ヤマト運輸": "ヤマト運輸",
  "魚民": "モンテローザ",
  "AOKI": "AOKI",
  "コメリ": "コメリ",
  "カラオケ まねきねこ": "コシダカ",
  "アパマンショップ": "アパマンショップホールディングス",
  "シャトレーゼ": "シャトレーゼ",
  "イエローハット": "イエローハット",
  "かつや": "アークランズ",
  "サンマルクカフェ": "サンマルクカフェ",
  "ABCマート": "エービーシー・マート",
  "日本電信電話株式会社": "日本電信電話",
  "KUMON": "公文教育研究会",
  "三井のリパーク": "三井不動産リアルティ",
  "ニッポンレンタカー": "ニッポンレンタカーサービス",
};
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
