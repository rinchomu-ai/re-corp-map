/**
 * 建物 → 住所（番まで）を公開用に分ける。入力は scripts/focus/addr-from-abr.ts の結果（都道府県ごと）
 *   npx tsx scripts/addr/build.ts [入力フォルダ] → public/data/addr/<0〜255>.json {cid: "東京都港区芝浦三丁目1番"}
 * 使うのは「その建物が一番近い住居番号の点が全部おなじ番で、いちばん近い点が5m以内（または20m以内で2番目の建物と5m以上の差）」だけ
 * （公式の住所が分かる約400棟で、番まで98%正しい。号までは27%しか合わないので出さない。2027-01-01）
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { placeBucket } from "../../src/data/buildingPlace";
const dir = process.argv[2] ?? "../re-corp-map-work/opendata/addr";
const PREF = "北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県".split(" ");
const KAN = "〇一二三四五六七八九";
const kan = (n: number): string => (n < 10 ? KAN[n] : (n >= 20 ? KAN[Math.floor(n / 10)] : "") + "十" + (n % 10 ? KAN[n % 10] : ""));
type Row = { a: string; d: number; n: number; blk: number; d2: number };
const best = new Map<string, { d: number; a: string }>();
let all = 0;
for (const f of readdirSync(dir).filter((f) => /^\d\d\.json$/.test(f))) {
  for (const [cid, x] of Object.entries(JSON.parse(readFileSync(join(dir, f), "utf8")) as Record<string, Row>)) {
    all++;
    if (x.blk !== 1 || !(x.d <= 5 || (x.d <= 20 && x.d2 - x.d >= 5))) continue;
    const [city, town, blk] = x.a.split("|");
    if (!city || !town || !/^\d+$/.test(blk)) continue;
    if (best.has(cid) && best.get(cid)!.d <= x.d) continue;
    best.set(cid, { d: x.d, a: PREF[Number(f.slice(0, 2)) - 1] + city + town.replace(/(\d+)丁目/, (_, n) => kan(Number(n)) + "丁目") + blk + "番" });
  }
}
const out = Array.from({ length: 256 }, (): Record<string, string> => ({}));
for (const cid of [...best.keys()].sort()) out[placeBucket(cid)][cid] = best.get(cid)!.a;
mkdirSync("public/data/addr", { recursive: true });
out.forEach((o, i) => writeFileSync(`public/data/addr/${i}.json`, JSON.stringify(o)));
console.log(`住所（番まで）: ${best.size}棟（点が見つかった ${all}棟のうち）`);
