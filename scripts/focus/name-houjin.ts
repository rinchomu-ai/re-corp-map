/**
 * 会社名らしい建物名（「○○製作所」「○○工務店 本社」）→ 同じ市区町村に登記された同じ名前の法人（2027-01-01。通信なし）
 *   npx tsx scripts/focus/name-houjin.ts <全国版CSV> <named-rest の出力…> [--write]
 * 同じ市区町村に同じ名前の法人が1つだけのときに限る。サンライズ・さくら のようなアパートと紛れる名前は使わない
 * 答え合わせ：会社情報のある建物のうち、名前以外の資料で会社が分かっているもの
 */
import { createReadStream, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const J = (f: string) => JSON.parse(readFileSync(f, "utf8")), W = "../re-corp-map-work/ksj";
const [csv, ...rest] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const N = (s: string) => s.normalize("NFKC").replace(/[\s　・･.,\-‐－―'’&]/g, "").toLowerCase().replace(/ヶ/g, "ケ");
const LEGAL = /株式会社|有限会社|合同会社|合資会社|合名会社|協同組合|企業組合/;
const BIZ = /工業|製作所|製作|建設|運輸|商事|産業|商店|製菓|酒造|醸造|印刷|電機|電気|電設|電工|自動車|鉄工|鉄工所|工務店|設備|興業|物流|運送|通商|食品|薬品|化学|化成|金属|木材|製材|水産|石油|精機|精工|技研|エンジニアリング|モータース|商会|不動産|建築|塗装|土木|住宅|製紙|製鋼|鋼業|紙業|繊維|織物|染工|ガラス|硝子|ゴム|プラスチック|樹脂|機械|機工|工機|計器|電子|交通|観光|タクシー|バス|陸運|海運|倉庫|冷蔵|製麺|製茶|茶舗|製粉|製氷|牧場|農園|造園|石材|瓦|板金|防水|内装|家具|楽器|書店|出版|新聞|葬祭|石油店|ガス|重機|リース|車体|整備|鈑金|組$|屋$/;
const NG = /旧|跡|予定|市営|県営|町営|村営|都営|公民館|集会|記念|団地|住宅$|寮|社宅|アパート|マンション|ハイツ|コーポ|荘$|駅|組合$|高校|学校|大学|神社|寺$|公園|センター$|会館|役場|市役所|体育|消防|保育|幼稚|図書|駐車|店舗|居酒屋|食堂|レストラン|カフェ|ラーメン|銭湯/;
const NG2 = /ビル|タワー|プラザ|ヒルズ|コート|パーク|ハウス|メゾン|ヴィラ|レジデンス|医院|歯科|クリニック|薬局|病院|館$|堂$|会$|銀行|信用|ホーム|ドーム|文化|球場|塔$/;
const TAIL = /(?:第?[一二三四五六七八九十\d]+)?(?:本社工場|本社ビル|本社社屋|本社|本店|工場|社屋|事務所|営業所|支店|倉庫|ビル|展示場|作業場|事業所|物流センター|配送センター|研究所)?(?:第?[一二三四五六七八九十\d]+)?(?:号?棟|号館)?$/;
const base = (raw: string) => { const s = N(raw).replace(/\(.*?\)/g, ""); if (NG.test(s) || LEGAL.test(s)) return null; let t = s; for (let i = 0; i < 2; i++) { const u = t.replace(TAIL, ""); if (u.length >= 4) t = u; } if (!BIZ.test(t)) return s.length >= 5 && (s.match(/[一-龥]/g) ?? []).length >= 2 && !NG2.test(s) ? [s] : null; // 会社らしい言葉のない名前は、漢字が2文字以上・5文字以上で、完全に同じものだけ（カタカナだけの名前は84%しか合わない）
  return t.length >= 4 && BIZ.test(t) && !/^(?:中央|日本|東洋|第一|大和|朝日|共立|協和|三和)?(?:工業|産業|建設|商事|自動車|製作所|商店|倉庫|機械)$/.test(t) ? [...new Set([s, t])].filter((x) => x.length >= 4) : null; };
const G = 0.05, grid = new Map<string, [number, number, string][]>(), put = (x: number, y: number, c: string) => { const k = `${Math.floor(x / G)},${Math.floor(y / G)}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push([x, y, c]); };
for (const f of J(`${W}/p29x/P29-23.geojson`).features) put(f.geometry.coordinates[0], f.geometry.coordinates[1], f.properties.P29_001);
for (const g of readdirSync(`${W}/p05x`).filter((x) => x.endsWith(".geojson"))) for (const f of J(`${W}/p05x/${g}`).features) put(f.geometry.coordinates[0], f.geometry.coordinates[1], f.properties.P05_001);
const codes = (lng: number, lat: number) => { const o: [number, string][] = [], x = Math.floor(lng / G), y = Math.floor(lat / G); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const a of grid.get(`${x + i},${y + j}`) ?? []) o.push([Math.hypot((a[0] - lng) * 91, (a[1] - lat) * 111), a[2].padStart(5, "0")]); return new Set(o.sort((a, b) => a[0] - b[0]).slice(0, 5).map((z) => z[1])); };
const h = J("public/data/hints/index.json"); type B = { cid: string; name: string; lng: number; lat: number; m2: number; codes: Set<string>; truth: string[] | null };
let old: Record<string, unknown> = {}; try { old = J("data/focus/tenants/name-houjin.json"); } catch {}
const want = new Map<string, B[]>(), add = (b: Omit<B, "codes">) => { const k = base(b.name); if (!k) return; const x = { ...b, codes: codes(b.lng, b.lat) }; for (const q of k) (want.get(q) ?? want.set(q, []).get(q)!).push(x); };
for (const f of rest) for (const [cid, r] of Object.entries(J(f)) as [string, [string, string | null, number, number, number]][]) if ((!h.buildings[cid] || old[cid]) && r[4] >= 40 && !/apartments|residential|house|dormitory/.test(r[1] ?? "")) add({ cid, name: r[0], lng: r[2], lat: r[3], m2: r[4], truth: null });
for (const [cid, v] of Object.entries(h.buildings) as [string, [string, string, number, number, number[][]]][]) { if (!v[0] || old[cid] || v[2] == null) continue; const t = v[4].filter((r) => /owner|operator|developer|tenant/.test(h.roles[r[1]][0]) && !/^(?:name|brand)/.test(String(h.companies[r[0]][0]))).map((r) => N(String(h.companies[r[0]][1]))); if (t.length) add({ cid, name: v[0], lng: v[2], lat: v[3], m2: 0, truth: t }); }
console.log("調べる名前", want.size);
const hit = new Map<string, Set<string>>(), hb = new Map<string, B>(); let n = 0;
for await (const l of createInterface({ input: createReadStream(csv, "utf8"), crlfDelay: Infinity })) {
  n++; const c = l.replace(/"/g, "").split(","); const nm = c[6]; if (!nm || !LEGAL.test(nm) || c[18] || c[23] === "0") continue;
  const bs = want.get(N(nm).replace(LEGAL, "")); if (!bs) continue; const code = c[13] + c[14];
  for (const b of bs) if (b.codes.has(code)) { (hit.get(b.cid) ?? hit.set(b.cid, new Set()).get(b.cid)!).add(nm.normalize("NFKC")); hb.set(b.cid, b); }
}
const out: Record<string, unknown> = {}; let multi = 0; const okk: Record<string, number[]> = {}; const ok = [0, 0], bad: string[] = [], ex: string[] = [];
for (const [cid, s] of hit) { const b = hb.get(cid)!; if (s.size > 1) { multi++; continue; } const co = [...s][0]; if (b.truth) { ok[1]++; const g = (okk[BIZ.test(N(b.name)) ? "会社らしい言葉あり" : "なし"] ??= [0, 0]); g[1]++; const k = N(co).replace(LEGAL, ""); if (b.truth.some((t) => t.includes(k) || k.includes(t.replace(LEGAL, "")))) (ok[0]++, g[0]++); else if (!BIZ.test(N(b.name))) bad.push(`${b.name}：判定 ${co}／資料 ${b.truth.slice(0, 2).join("・")}`); continue; }
  if (!BIZ.test(N(b.name))) ex.push(`${b.name}→${co}`); out[cid] = { name: b.name, lng: b.lng, lat: b.lat, relations: [{ role: "operator", company: co, source_url: "https://www.houjin-bangou.nta.go.jp/", note: `推定：建物名と同じ名前の法人が、同じ市区町村に1社だけ登記されている（国税庁法人番号公表サイト）。未確認` }] }; }
console.log({ 行: n, 建物: Object.keys(out).length, 同名2社以上で保留: multi, 答え合わせ: okk }); console.log(ex.filter((_, i) => i % Math.ceil(ex.length / 40) === 0).join(" / ")); console.log("食い違い", bad.slice(0, 25).join(" ｜ "));
const OUTF = process.argv.find((a) => a.startsWith("--out="))?.slice(6); if (OUTF) writeFileSync(OUTF, JSON.stringify(out)); // 推定の名前（est-names.mjs）用
if (process.argv.includes("--write")) writeFileSync("data/focus/tenants/name-houjin.json", "{\n" + Object.entries(out).map(([c, v]) => `${JSON.stringify(c)}:${JSON.stringify(v)}`).join(",\n") + "\n}\n");
