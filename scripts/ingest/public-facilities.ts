/**
 * 国・都道府県・市区町村の建物に「設置者」を付ける（2026-12-31 ユーザー指示「国や地方自治体の建物を増やしてほしい、正確な情報で」）
 *   npx tsx scripts/ingest/public-facilities.ts [作業フォルダ=../re-corp-map-work/ksj]
 *   → data/ingest/public-facilities/relations.json（publish.ts が読む）
 *
 * 1. 国土数値情報 学校 P29-23（2023年度）・市町村役場等及び公的集会施設 P05-22（2022年）。どちらも CC BY 4.0（商用可）
 *    - 国の機関 P28・警察署 P18・消防署 P17・文化施設 P27 は「非商用」なので使わない
 *    - 建物は、名前が合うもの（約250m以内）か、点がちょうど中にある名前なしの建物だけ
 *    - P05 の分類5（集会施設）は町内会館・民間が混ざるので使わない
 * 2. 地図の建物名だけで設置者が決まるもの（「柏市立〇〇」「〇〇警察署」「〇〇税務署」「県営〇〇住宅」など）。
 *    市区町村・都道府県は、近くの公式データの点の行政区域コードで確かめ、名前と場所が合わないものは入れない
 */
import { open } from "node:fs/promises";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const ROOT = join(import.meta.dirname, "..", "..");
const W = process.argv[2] ?? join(ROOT, "../re-corp-map-work/ksj");
const N = (s: string) => s.normalize("NFKC").replace(/[\s　\u200b\ufeff]/g, "").replace(/ヶ/g, "ケ");
const PREFS = "北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県".split(" ");
const muniRaw = JSON.parse(readFileSync(join(ROOT, "public/data/muni.json"), "utf8")) as Record<string, string>;
/** 行政区域コード → 市区町村（政令市の区は市に直す。東京23区はそのまま） */
const cityOf = (code: string): string | null => {
  const full = muniRaw[code.replace(/^0/, "")];
  if (!full) return null;
  const pref = PREFS[+code.slice(0, 2) - 1];
  let c = full.startsWith(pref) ? full.slice(pref.length) : full;
  if (pref !== "東京都") c = c.replace(/^(.+?市).+区$/, "$1");
  return c.replace(/^.+郡(?=.+[町村]$)/, "");
};
const muniNames = new Set(Object.keys(muniRaw).map((k) => N(cityOf(k.padStart(5, "0")) ?? "")));
const prefOf = (code: string) => PREFS[+code.slice(0, 2) - 1];

type Pt = { lng: number; lat: number; name: string; core: string; code: string; body: string; src: "P29" | "P05" };
const pts: Pt[] = [];
const all: { lng: number; lat: number; code: string }[] = []; // 場所 → 市区町村の判定用
const core = (s: string) => N(s).replace(/^.{1,12}?(?:都|道|府|県|市|区|町|村|組合)立(?!体育)/, "").replace(/^(?:市|県|都|府|道|区|町|村|国|公)立/, "").replace(/^(?:国立大学法人)/, "");
for (const f of JSON.parse(readFileSync(join(W, "p29x/P29-23.geojson"), "utf8")).features) {
  const p = f.properties, [lng, lat] = f.geometry.coordinates;
  all.push({ lng, lat, code: p.P29_001 });
  if (p.P29_007 === "2" || /組合|広域/.test(p.P29_004)) continue; // 休校・組合立（どの市かが決まらない）
  const cls = +p.P29_003, adm = p.P29_006, nm = N(p.P29_004);
  let body: string | null = null;
  if (adm === "3" && ![16005, 16006, 16007].includes(cls)) body = cityOf(p.P29_001);
  else if (adm === "2" && ![16005, 16006, 16007].includes(cls)) body = prefOf(p.P29_001);
  else if (adm === "1" && cls === 16007 && /大学$/.test(nm) && !/大学校/.test(nm)) body = `国立大学法人${nm}`;
  else if (adm === "1" && cls === 16005) body = "国立高等専門学校機構";
  else if (adm === "1") { const m = nm.match(/^(.+?大学)(?:.*附属|.*付属)/); if (m) body = `国立大学法人${m[1]}`; }
  // 名前に別の自治体の「立」が付いているときは使わない（隣の市が設置した学校など）
  const est = nm.match(/^(.{1,12}?[都道府県市区町村])立(?!体育)/)?.[1];
  if (body && est && adm !== "1" && N(body) !== est && !N(prefOf(p.P29_001) + body).endsWith(est) && !est.endsWith(N(body))) body = null;
  if (body) pts.push({ lng, lat, name: p.P29_004, core: core(p.P29_004), code: p.P29_001, body, src: "P29" });
}
for (const g of readdirSync(join(W, "p05x")).filter((x) => x.endsWith(".geojson")))
  for (const f of JSON.parse(readFileSync(join(W, "p05x", g), "utf8")).features) {
    const p = f.properties, [lng, lat] = f.geometry.coordinates;
    all.push({ lng, lat, code: p.P05_001 });
    const body = cityOf(p.P05_001), nm = N(p.P05_003 ?? "");
    if (!body || p.P05_002 === "5" || !nm || /コーナー|窓口|郵便局|駅|組合|自治|町内会|集会所|分館|類似|農協|JA|会社|社会福祉協議会|(?<!地)区公民館/.test(nm)) continue;
    pts.push({ lng, lat, name: p.P05_003, core: core(p.P05_003), code: p.P05_001, body, src: "P05" });
  }
console.log("公式データの点", pts.length, "場所の判定用", all.length);

// 場所 → 市区町村：近い点の行政区域コード
const G = 0.05, grid = new Map<string, typeof all>();
for (const a of all) { const k = `${Math.floor(a.lng / G)},${Math.floor(a.lat / G)}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push(a); }
const nearCodes = (lng: number, lat: number): { code: string; d: number }[] => {
  const o: { code: string; d: number }[] = [];
  const x = Math.floor(lng / G), y = Math.floor(lat / G);
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) for (const a of grid.get(`${x + i},${y + j}`) ?? []) o.push({ code: a.code, d: Math.hypot((a.lng - lng) * 91, (a.lat - lat) * 111) });
  return o.sort((a, b) => a.d - b.d);
};
/** 建物名だけで決まる設置者。決まらなければ null */
function byName(raw: string, lng: number, lat: number): { body: string; why: string } | null {
  const s = N(raw);
  if (/跡|旧|(?:前|店|駅|口)$|駅|郵便局|が入る|薬局|歯科|クリニック|コンビニ|セブン|ローソン|ファミリーマート|ホテル|マンション|ビル$|組合|公社|大学|短期|病院|医療センター|寺|神社|(?<!地)元(?!町)|工事|計画|仮設|バス停/.test(s)) return null;
  // 国の庁舎（2026-12-31 利用者が衆議院第二議員会館を足したのを受けて）
  if (s === "迎賓館") return Math.hypot(lng - 139.7284, lat - 35.6802) < 0.004 ? { body: "国", why: "迎賓館赤坂離宮" } : null; // ほかの「迎賓館」は結婚式場など
  if (/^(?:中央合同庁舎第?\d+号館.{0,8}|.{1,10}(?:地方|港湾)合同庁舎(?:.{0,4}館)?|(?:衆|参)議院(?:第[一二]|第\d)?議員会館|(?:衆|参)議院.{0,4}議長公邸|国会議事堂|(?:内閣)?総理大臣(?:官邸|公邸)|首相官邸|迎賓館赤坂離宮|国立国会図書館(?:.{0,3}館)?|最高裁判所|憲政記念館|(?:外務|財務|経済産業|防衛|文部科学|農林水産|国土交通|厚生労働|法務|総務|環境)省(?:本館|別館|庁舎|本庁舎|総合庁舎|.{0,2}庁舎)?|(?:警察|特許|気象|会計検査院|内閣府)庁?(?:本庁舎|庁舎)?|皇宮警察本部)$/.test(s)) return { body: "国", why: "国の庁舎の名前" };
  let kind: "national" | "pref" | "city" | "est" | "fire" | null = null, body = "", unit = "", head = "";
  const est = s.match(/^(.{1,14}?[都道府県市区町村])立(?!体育|川|山|石|花|野)/)?.[1];
  if (est) kind = "est";
  else if (/^.{1,8}警察署(?:本館|別館|庁舎)?$/.test(s) || /^.{2,6}(?:警察本部|警察本部庁舎)$/.test(s)) kind = "pref";
  else if (/^.{1,8}税務署$/.test(s)) [kind, body] = ["national", "国税庁"];
  else if (/^.{1,8}(?:地方|家庭|簡易|高等)裁判所(?:.{1,8}支部)?$/.test(s)) [kind, body] = ["national", "裁判所"];
  else if (/^.{1,8}(?:地方|高等|区)検察庁(?:.{1,8}支部)?$/.test(s)) [kind, body] = ["national", "検察庁"];
  else if (/^.{1,8}(?:地方)?法務局(?:.{1,8}(?:支局|出張所))?$/.test(s)) [kind, body] = ["national", "法務省"];
  else if (/^.{1,8}(?:公共職業安定所|労働基準監督署)$|^ハローワーク.{1,8}$/.test(s) && !/プラザ|コーナー/.test(s)) [kind, body] = ["national", "厚生労働省"];
  else if (/^.{1,8}(?:刑務所|拘置所|少年院|少年鑑別所)$/.test(s)) [kind, body] = ["national", "法務省"];
  else if (/^.{1,8}地方気象台$/.test(s)) [kind, body] = ["national", "気象庁"];
  else if (/^(?:陸上|海上|航空)自衛隊/.test(s)) [kind, body] = ["national", "防衛省"];
  else if (/(?:住宅|団地|アパート)/.test(s) && /(?<!市町)[都道府県市区町村]営/.test(s) && !/公民館|管理事務所|商店|保育|診療|自治会|改善|鉄道営|公園|駐車/.test(s)) {
    // 公営住宅（都営・道営・府営・県営・市営・区営・町営・村営）。「○○市営」は名前の市、なければ所在地の市区町村
    const m = s.match(/^(.*?)([都道府県市区町村])営/)!;
    kind = "都道府県".includes(m[2]) ? "pref" : "city";
    unit = m[2];
    head = m[1];
  }
  else if (/^.{1,8}消防(?:署|本部|局)(?:.{1,8}(?:分署|出張所))?$/.test(s)) kind = "fire";
  else if (/^.{1,8}(?:市|区|町|村)(?:役所|役場)(?:本庁舎|.{0,3}庁舎|.{0,3}館)?$/.test(s) || /^.{2,4}(?:都庁|道庁|府庁|県庁)(?:本庁舎|.{0,3}庁舎|.{0,3}館)?$/.test(s)) kind = "est";
  if (!kind) return null;
  if (kind === "national") return { body, why: "国の機関の名前" };
  const c = nearCodes(lng, lat);
  if (!c.length || c[0].d > 6) return null;
  const pref = prefOf(c[0].code);
  if (kind === "pref") {
    if (c.slice(0, 5).some((x) => prefOf(x.code) !== pref)) return null; // 県境は決めない
    if (unit && !pref.endsWith(unit)) return null; // 都営なら東京都、府営なら京都府・大阪府のはず
    return { body: pref, why: "名前の種類と所在地の都道府県" };
  }
  if (kind === "city") {
    const city = cityOf(c[0].code);
    if (!city || c.slice(0, 5).some((x) => cityOf(x.code) !== city) || !city.endsWith(unit)) return null;
    if (head.length >= 2 && muniNames.has(head + unit) && head + unit !== N(city)) return null; // 名前の市と所在地の市が違う
    return { body: city, why: "名前の種類と所在地の市区町村" };
  }
  // 「○○市立」「○○市役所」「○○市消防署」：名前の自治体が、近くの自治体と一致するときだけ
  const near = [...new Set(c.filter((x) => x.d < 6).slice(0, 80).map((x) => x.code))];
  if (kind === "fire") {
    if (pref === "東京都" && lat > 35.4 && !/稲城/.test(s) && c.slice(0, 5).every((x) => prefOf(x.code) === "東京都")) return { body: "東京都", why: "東京消防庁の管内" };
    const hit = near.map(cityOf).find((m) => m && s.startsWith(N(m)));
    return hit ? { body: hit, why: "名前の市区町村が所在地と一致" } : null;
  }
  const want = est ?? s.match(/^(.+?[市区町村])(?:役所|役場)/)?.[1] ?? null;
  if (!want) { return s.startsWith(pref) || s.startsWith(pref + "庁") ? { body: pref, why: "名前の都道府県が所在地と一致" } : null; }
  if (N(pref) === want) return { body: pref, why: "名前の都道府県が所在地と一致" };
  for (const code of near) {
    const m = cityOf(code);
    if (m && (want === N(m) || want === N(prefOf(code) + m) || (want.endsWith(N(m)) && /郡|市/.test(want.slice(0, -N(m).length))))) return { body: m, why: "名前の市区町村が所在地と一致" };
    // 政令市の区役所（「札幌市中央区役所」「中央区役所」）
    const full = muniRaw[code.replace(/^0/, "")] ?? "";
    if (m && /区$/.test(want) && N(full).endsWith(want)) return { body: m, why: "名前の区が所在地と一致" };
  }
  return null;
}

const file = join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const fh = await open(file, "r");
const source: Source = { getKey: () => file, getBytes: async (o, l) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } };
const pm = new PMTiles(source);
const Z = 14, n = 2 ** Z;
const fx = (lon: number) => ((lon + 180) / 360) * n;
const fy = (lat: number) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
const byTile = new Map<string, Pt[]>();
for (const p of pts) { const k = `${Math.floor(fx(p.lng))}/${Math.floor(fy(p.lat))}`; (byTile.get(k) ?? byTile.set(k, []).get(k)!).push(p); }
const h = await pm.getHeader();
type Hit = { cid: string; name: string; body: string; note: string; url: string; lng: number; lat: number; by: string };
const out = new Map<string, Hit>();
const URLS = { P29: "https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-P29-2023.html", P05: "https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-P05-2022.html" };
const label = { P29: "学校・2023年度", P05: "市町村役場等・2022年" };
const SUF = /^(?:校舎|本校舎|体育館|屋内運動場|本館|別館|新館|北館|南館|東館|西館|北校舎|南校舎|東校舎|西校舎|新校舎|管理棟|教室棟|特別教室棟|本庁舎|庁舎|新庁舎|別庁舎|第?\d+校舎|\d+号館|武道場|格技場|プール|分庁舎)?$/;
const inside = (x: number, y: number, rings: { x: number; y: number }[][]) => { let c = false; for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i].y > y !== r[j].y > y && x < ((r[j].x - r[i].x) * (y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) c = !c; return c; };
const stat: Record<string, number> = {};
for (let x = Math.floor(fx(h.minLon)); x <= Math.floor(fx(h.maxLon)); x++)
  for (let y = Math.floor(fy(h.maxLat)); y <= Math.floor(fy(h.minLat)); y++) {
    const t = await pm.getZxy(Z, x, y);
    if (!t?.data) continue;
    let buf = Buffer.from(t.data);
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
    const L = new VectorTile(new Pbf(buf)).layers.building;
    if (!L) continue;
    const own = byTile.get(`${x}/${y}`) ?? [];
    const around: Pt[] = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) around.push(...(byTile.get(`${x + i}/${y + j}`) ?? []));
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i), name = String(f.properties.name ?? "").trim(), cid = String(f.properties.cid ?? "");
      if (!cid || out.has(cid) || (!name && !own.length)) continue;
      const g = f.loadGeometry(), a = g[0]?.[0];
      if (!a) continue;
      const lng = ((x + a.x / L.extent) / n) * 360 - 180, lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + a.y / L.extent)) / n))) * 180) / Math.PI;
      const add = (nm: string, body: string, note: string, url: string, by: string) => { out.set(cid, { cid, name: nm, body, note, url, lng: +lng.toFixed(6), lat: +lat.toFixed(6), by }); stat[by] = (stat[by] ?? 0) + 1; };
      if (name) {
        const c = core(name);
        const hit = c.length >= 3 && around.find((p) => Math.hypot((p.lng - lng) * 91000, (p.lat - lat) * 111000) < 300 && c.startsWith(p.core) && SUF.test(c.slice(p.core.length)));
        if (hit) { add(name, hit.body, `国土数値情報（${label[hit.src]}）の「${hit.name}」と名前・位置が一致。設置者は管理者の区分と所在地から`, URLS[hit.src], hit.src + " 名前一致"); continue; }
        const b = byName(name, lng, lat);
        if (b) add(name, b.body, `建物名から設置者を判定（${b.why}）`, /^(?:way|relation|node)\//.test(cid) ? `https://www.openstreetmap.org/${cid}` : "https://www.mlit.go.jp/plateau/", "建物名");
      } else {
        const hit = own.find((p) => inside((fx(p.lng) - x) * L.extent, (fy(p.lat) - y) * L.extent, g));
        if (hit && hit.src === "P29") add(hit.name, hit.body, `国土数値情報（${label[hit.src]}）の「${hit.name}」の位置の建物。設置者は管理者の区分と所在地から`, URLS[hit.src], hit.src + " 位置");
        else if (hit && /役所|役場|庁舎|支所|公民館/.test(hit.name)) add(hit.name, hit.body, `国土数値情報（${label[hit.src]}）の「${hit.name}」の位置の建物`, URLS[hit.src], hit.src + " 位置");
      }
    }
  }
await fh.close();
writeFileSync(join(ROOT, "data/ingest/public-facilities/relations.json"), JSON.stringify({ extracted_at: new Date().toISOString(), license: "国土数値情報（学校 P29-23・市町村役場等及び公的集会施設 P05-22、国土交通省）CC BY 4.0 を加工。建物名は © OpenStreetMap contributors (ODbL)", buildings: [...out.values()] }) + "\n");
console.log("建物", out.size, stat);
