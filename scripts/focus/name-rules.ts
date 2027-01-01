/**
 * 建物名と場所だけで、設置者・使っている会社が一つに決まるものを拾う（2027-01-01。通信なし）
 *   npx tsx scripts/tiles/named-rest.ts … で書き出した「名前はあるのに会社の情報がない建物」を入力にする
 *   npx tsx scripts/focus/name-rules.ts <named-rest の出力…> [--write]
 * - 設置者（自治体）→ data/ingest/public-facilities/names2.json：交番・駐在所・警察署（都道府県）、○○市立・県立、市営・県営、○○市＋公共施設の名前
 * - 入居（金融機関・郵便局）→ data/focus/tenants/name-tenants.json：○○銀行○○支店、信用金庫、信用組合、労働金庫、郵便局
 * 決めないもの：旧・跡・元の付く名前、合併でなくなった銀行の名前、簡易郵便局（受託者が別）、農協（合併が多く古い名前が残る）、病院（独立行政法人に移ったものが多い）、県境・市境に近いもの
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BRAND_CO, NAME_BRAND_CO } from "../lib/shop-brands";
const W = "../re-corp-map-work/ksj";
const PREFS = "北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県".split(" ");
const N = (s: string) => s.normalize("NFKC").replace(/[\s　\u200b\ufeff]/g, "").replace(/ヶ/g, "ケ");
const J = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const muni = J("public/data/muni.json") as Record<string, string>;
const prefOf = (c: string) => PREFS[+c.slice(0, 2) - 1];
const cityOf = (c: string) => { const f = muni[c.replace(/^0/, "")]; if (!f) return null; const p = prefOf(c); let s = f.startsWith(p) ? f.slice(p.length) : f; if (p !== "東京都") s = s.replace(/^(.+?市).+区$/, "$1"); return s.replace(/^.+郡(?=.+[町村]$)/, ""); };
const G = 0.05, grid = new Map<string, [number, number, string][]>();
const put = (lng: number, lat: number, code: string) => { const k = `${Math.floor(lng / G)},${Math.floor(lat / G)}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push([lng, lat, code]); };
for (const f of J(join(W, "p29x/P29-23.geojson")).features) put(f.geometry.coordinates[0], f.geometry.coordinates[1], f.properties.P29_001);
for (const g of readdirSync(join(W, "p05x")).filter((x) => x.endsWith(".geojson"))) for (const f of J(join(W, "p05x", g)).features) put(f.geometry.coordinates[0], f.geometry.coordinates[1], f.properties.P05_001);
/** 近い順の行政区域コード（2km ごとではなく点の近さ） */
const near = (lng: number, lat: number) => { const o: { c: string; d: number }[] = []; const x = Math.floor(lng / G), y = Math.floor(lat / G); for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) for (const a of grid.get(`${x + i},${y + j}`) ?? []) o.push({ c: a[2], d: Math.hypot((a[0] - lng) * 91, (a[1] - lat) * 111) }); return o.sort((a, b) => a.d - b.d); };
const same = (o: { c: string; d: number }[], f: (c: string) => string | null) => (o.length >= 5 && o[0].d < 8 && new Set(o.slice(0, 5).map((x) => f(x.c))).size === 1 ? f(o[0].c) : null);

const DROP = /旧|跡|元(?=.{0,3}(?:小|中|役))|閉|廃|予定|計画|仮設|仮庁舎|バス停|前店|前$|入口|ATM|駐車|駐輪|公衆便所|トイレ|便所|倉庫$|物置|車庫$/;
const PUB = /(?:公民館|図書館|体育館|庁舎|市民会館|市民センター|文化会館|文化センター|資料館|博物館|美術館|コミュニティ(?:センター|ーセンター)|保健センター|福祉センター|総合センター|交流センター|交流館|児童館|児童センター|学習センター|生涯学習館|スポーツセンター|武道館|温水プール|給食センター|学校給食|消防団.{0,12}|消防署.{0,12}|防災センター|支所|出張所|連絡所|市民館|公会堂|勤労青少年ホーム|老人福祉センター|隣保館|斎場|火葬場|水道局.{0,8}|浄水場.{0,6}|こども館|子育て支援センター)$/;
const NOTPUB = /農業協同|農協|JA|漁協|漁業|組合|商工会|社会福祉協議会|社協|医師会|歯科|法人|会社|シルバー人材|観光協会|森林|自治会|町内会|区民館|労働|銀行|信用|郵便|大学|私立|民間|ビル|マンション|駅|店$|病院|寺|神社/;
/** 自治体名そのもので始まるときだけ使う、広めの施設の名前（2027-01-01・12回目） */
const PUB2 = /(?:保育園|保育所|幼稚園|こども園|小学校|中学校|弓道場|テニスコート|プール|体育場|運動場|球場|野球場|記念館|清掃工場|清掃センター|クリーンセンター|処理場|処理センター|ポンプ場|備蓄倉庫|防災倉庫|収納庫|水防倉庫|車庫|ステーション|公営住宅|職員住宅|教職員住宅|教員住宅|診療所|役場.{0,8}|市役所.{0,10}|区役所.{0,10}|卸売市場|民会館|公会堂|集会所|憩の家|いこいの家|調理場|教育委員会|消防本部|消防署.{0,8}|分団.{0,8}|埋蔵文化財.{0,8}|(?:ふれあい|福祉|保健|老人|高齢者|介護|子育て|女性|青少年|市民|町民|区民|村民|農村|改善|研修|環境|下水道|水道|浄化|産業|観光|文化|体育|総合|地域|生活|情報|防災|消防|教育|児童|障害者).{0,10}センター.{0,6}|総合福祉会館|福祉会館|避難タワー)$/;
const NOTPUB2 = /包括支援|介護支援|動物|ガス|JR|イオン|第三セクター|医師|薬剤師|振興会|協会|協議会|福祉会(?!館)|指定管理|仮設|駅前|マーケット|サービスステーション|給油|ENEOS/;
/** 設置者 */
function establisher(raw: string, lng: number, lat: number): { body: string; why: string; kind: string } | null {
  const s = N(raw); if (DROP.test(s)) return null;
  if (/(?:交番|駐在所|警察署|警察署(?:本館|別館|庁舎)|幹部交番|警察署.{1,10}(?:交番|駐在所|警察官派出所|分庁舎))$/.test(s) && !/防犯|ふれあい|自主|民間|皇宮|店/.test(s)) { const p = same(near(lng, lat), prefOf); return p ? { body: p, why: "警察の施設なので、所在地の都道府県", kind: "警察" } : null; }
  // 国の庁舎。貸しビルに入ることの多いハローワーク・年金事務所は入れない
  if (/^(?:[^店駅前]{0,14})(?:税務署|国税局|(?:地方|家庭|簡易|高等)裁判所|(?:地方|区)検察庁|法務局|労働基準監督署|刑務所|拘置所|少年院|少年鑑別所|海上保安(?:部|署|本部)|自衛隊[^ ]{0,10}|駐屯地|気象台|(?:河川|国道|河川国道|砂防|港湾)事務所)(?:庁舎|本館|別館|.{1,6}(?:支部|支局|出張所))?$/.test(s) && !/県|都道|府|市営|協力|税理/.test(s.replace(/都|京都/, ""))) return { body: "国", why: "国の機関の庁舎の名前", kind: "国の庁舎" };
  if (/消防団/.test(s) && !/私設|本部町|協議会|記念|会館/.test(s) || /分団.{0,6}(?:詰所|屯所|器具庫|機械器具置場|消防小屋)$/.test(s)) { const o = near(lng, lat); const w = s.match(/^(.{1,6}?[市町村])消防団/)?.[1], b = (w && o.filter((x) => x.d < 6).map((x) => cityOf(x.c)).find((c) => c && N(c) === w)) || same(o, cityOf); return b && (prefOf(o[0].c) !== "東京都" || (w && N(b) === w && /[市町村]$/.test(b))) ? { body: b, why: "消防団の施設は市町村のもの", kind: "消防団" } : null; }
  if (/^UR都市機構/.test(s)) return { body: "UR都市機構", why: "名前がUR都市機構", kind: "UR" };
  if (/^NHK.{0,10}(?:放送局|放送会館|放送センター|支局|送信所|放送所|中継局|会館)/.test(s)) return { body: "日本放送協会", why: "NHKの施設の名前", kind: "NHK" };
  if (/^NTT(?:西日本|東日本)/.test(s) || /^NTT.{1,12}(?:電話交換(?:センター?|センタ|所|局)|交換局|交換所|電話局)$/.test(s)) { const pr = same(near(lng, lat), prefOf); if (!pr) return null; const east = PREFS.indexOf(pr) <= 14 || /山梨県|長野県/.test(pr); const b = east ? "NTT東日本" : "NTT西日本"; return (/^NTT[西東]日本/.test(s) && !s.startsWith(b)) ? null : { body: b, why: "NTTの電話局の名前と所在地（東日本・西日本の営業地域）", kind: "NTT" }; }
  if (!/[都道府県市区町村][立営]/.test(s) && !((PUB.test(s) || PUB2.test(s)) && !NOTPUB.test(s) && /[市区町村]/.test(s))) return null;
  const o = near(lng, lat); if (!o.length || o[0].d > 8) return null;
  const pref = prefOf(o[0].c), cities = [...new Set(o.filter((x) => x.d < 6).slice(0, 80).map((x) => x.c))];
  const hit = (w: string) => { if (w === N(pref)) return pref; for (const c of cities) { const m = cityOf(c); if (m && (w === N(m) || w === N(prefOf(c) + m) || (w.endsWith(N(m)) && /郡/.test(w)))) return m; } return null; };
  if (/歯科|クリニック|薬局|組合|大学|私立|公社|財団|病院|医療センター/.test(s)) return null; // 病院は独立行政法人に移ったものが多い
  let m = s.match(/^(.{1,14}?[都道府県市区町村])立(?!体育|川|山|石|花|野)/);
  if (m) { const b = hit(m[1]); return b ? { body: b, why: "名前の自治体が所在地と一致", kind: "○○立" } : null; }
  m = s.match(/^([都道府県市区町村])立(?!体育|川|山|石|花|野)/);
  if (m) { const b = "都道府県".includes(m[1]) ? same(o, prefOf) : same(o, cityOf); return b?.endsWith(m[1]) ? { body: b, why: "名前の種類と所在地の自治体", kind: "市立・県立" } : null; }
  m = s.match(/^(.{0,8}?)([都道府県市区町村])営(?!農|業|繕|林|利)/);
  if (m && !/国鉄|私|市場|地下鉄|バス/.test(s) && !(m[1] && /[経運自直]$/.test(m[1] + m[2]))) { const b = "都道府県".includes(m[2]) ? same(o, prefOf) : m[1].length >= 2 && hit(m[1] + m[2]) ? hit(m[1] + m[2]) : same(o, cityOf); return b?.endsWith(m[2]) && (!m[1] || m[1].length < 2 || N(b) === m[1] + m[2] || !/[市町村]/.test(m[2]) || N(b).startsWith(m[1])) ? { body: b, why: "名前の種類と所在地の自治体", kind: "市営・県営" } : null; }
  if (PUB.test(s) && !NOTPUB.test(s)) for (const c of cities) { const t = cityOf(c); if (t && N(t).length >= 2 && s.startsWith(N(t))) return { body: t, why: "名前の市区町村が所在地と一致", kind: "○○市の施設" }; }
  if (PUB2.test(s) && !NOTPUB.test(s) && !NOTPUB2.test(s)) for (const c of cities) { const t = cityOf(c); if (t && N(t).length >= 2 && s.startsWith(N(t)) && s.length > N(t).length + 2) return { body: t, why: "名前の市区町村が所在地と一致", kind: "○○市の施設（広め）" }; }
  return null;
}

const GONE = /^(?:青森銀行|みちのく銀行|愛知銀行|中京銀行|八十二銀行|長野銀行|三重銀行|第三銀行|親和銀行|十八銀行|十八新和銀行|近畿大阪銀行|第四銀行|北越銀行|三菱東京UFJ銀行|東京三菱UFJ銀行|泉州池田銀行|ナント銀行|海邦銀行|川崎銀行|新生銀行|徳島銀行|大正銀行|熊本ファミリー銀行)$/;
const NOTBANK = /機械銀行|情報銀行|血液|人材|骨髄|種子|加島|銀行協会|銀行会館|銀行記念|貨幣/;
const ROKIN = /^(?:北海道|東北|中央|新潟県|長野県|静岡県|北陸|東海|近畿|中国|四国|九州|沖縄県)労働金庫$/; // 今ある13の労働金庫
const BR = "(?:.{0,16}(?:支店|本店|本部|本店営業部|出張所|営業部|支所|事業部|営業所|センター|本館|別館|ビル))?";
/** 店の名前：まぎらわしいものは大きさ（㎡）で絞る。0 は「○○店」と付くときだけ */
const SIZE: Record<string, [number, number]> = { コジマ: [900, 30000], サンエー: [900, 1e5], ユニバース: [900, 30000], アベイル: [300, 9999], バースデイ: [300, 9999], シャンブル: [300, 9999], コスモス: [700, 9999], ライフ: [700, 30000], イオン: [1500, 1e6], 松屋: [60, 500], 吉野家: [60, 500], ジョイフル: [150, 700], トライアル: [900, 1e5], 万代: [600, 20000], 原信: [900, 20000], ベルク: [900, 20000], カスミ: [900, 20000], バロー: [900, 1e5], ベイシア: [900, 1e5], サンキ: [500, 9999], サンディ: [400, 9999], ナフコ: [700, 1e5], 西友: [700, 1e5], ココス: [150, 900], ガスト: [150, 900], ニトリ: [900, 1e5], カインズ: [900, 1e5], ポプラ: [0, 0], コスモ: [0, 0], au: [0, 0], GU: [0, 0], ドコモ: [0, 0], タイムズ: [0, 0], ネオス: [0, 0], 郵便局: [0, 0], 日本郵便: [0, 0], ドミノ: [0, 0], 出光: [40, 900], かつや: [80, 500] };
const SHOP = Object.entries({ ...BRAND_CO, ...NAME_BRAND_CO }).map(([b, c]) => [N(b), c] as const).sort((a, b) => b[0].length - a[0].length);
function shop(raw: string, m2: number): { company: string; kind: string } | null {
  const s = N(raw); if (DROP.test(s) || /アパート|マンション|ハイツ|コーポ|荘$|寮|薬局.*薬局/.test(s)) return null;
  for (const [b, c] of SHOP) {
    if (!s.startsWith(b)) continue;
    const rest = raw.normalize("NFKC").trim().slice(0, 40).replace(/\s+/g, " "), tail = s.slice(b.length), z = SIZE[b];
    const spaced = new RegExp("^" + b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " ").test(rest);
    if (tail && !/^.{1,14}(?:店|営業所|支店|センター|SS|支社)$/.test(tail) && !(spaced && tail.length <= 12)) return null;
    if (z && !tail && !(m2 >= z[0] && m2 <= z[1])) return null;
    if (z && z[1] === 0 && !/店$/.test(tail)) return null;
    return { company: c, kind: "店の名前" };
  }
  return null;
}
/** 建物名に入っている会社名（「株式会社 ○○」「○○株式会社 △△工場」）。会社名の切れ目が分からないものは使わない */
function legal(raw: string): { company: string; kind: string } | null {
  const s = raw.normalize("NFKC").replace(/㈱/g, "株式会社").replace(/㈲/g, "有限会社").replace(/\(株\)/g, "株式会社").replace(/\(有\)/g, "有限会社").replace(/[\s　]+/g, " ").trim();
  if (DROP.test(s) || /[;；]|産業廃棄|産廃|処分場|リサイクル|発電|解体|宗教法人|農業生産|管理組合|社宅|寮/.test(s) || (s.match(/株式会社|有限会社|合同会社/g) ?? []).length !== 1) return null;
  const T = /(?:支店|営業所|出張所|工場|本社|支社|事務所|事業所|倉庫|センター|店|寮|社屋|研究所|製作所内|ビル|棟|課|部|館|室|車庫|作業所|配送所|物流|流通)\d*$/;
  // 「TOSHIBA 有限会社山口電機工業所」：前の言葉は看板。会社名は後ろ
  const sign = s.match(/^[^ ]+(?: [^ ]+)* ((?:株式会社|有限会社|合同会社)[^ ].*)$/);
  if (sign) return legal(sign[1]);
  let m = s.match(/^(株式会社|有限会社|合同会社) ?([^ ()「」・/]{2,20})(?: .*)?$/), form = "", body = "";
  if (m) { [, form, body] = m; if (/^(?:本社|工場)$/.test(body)) return null; const w = body.replace(/(?:本社|本社工場|本社ビル|本社社屋|工場|社屋)$/, ""); if (w !== body) body = w; if (T.test(body)) return null; }
  else if ((m = s.match(/^([^ ()「」・/]{2,20}) ?(株式会社|有限会社|合同会社)(?: ?.*)?$/))) [, body, form] = m; else return null;
  if (body.length < 2 || /^\d+$/.test(body)) return null;
  const front = s.startsWith(form);
  return { company: form === "株式会社" ? body : front ? form + body : body + form, kind: "会社名入り" };
}
const SECT: [RegExp, string][] = [[/^創価学会/, "創価学会"], [/^立正佼成会/, "立正佼成会"], [/^幸福の科学/, "幸福の科学"], [/^真如苑/, "真如苑"]];
const sect = (n: string) => { const s = N(n), x = DROP.test(s) ? null : SECT.find(([r]) => r.test(s)); return x ? { company: x[1], kind: "宗教法人" } : null; };
/** 使っている会社（入居） */
function user(raw: string): { company: string; kind: string } | null {
  const s = N(raw).replace(/^(?:株式会社|\(株\))/, "").replace(/\(.*?\)/g, ""); if (DROP.test(s) || NOTBANK.test(s) || /寮|社宅|研修|グラウンド|体育館|博物館|資料館|記念館/.test(s)) return null;
  let m = s.match(new RegExp(`^([^\\d]{1,12}?銀行)${BR}$`));
  if (m) return GONE.test(m[1]) || m[1].length < 4 ? null : { company: m[1], kind: "銀行" };
  m = s.match(new RegExp(`^([^\\d]{1,12}?(?:信用金庫|信用組合|労働金庫))${BR}$`));
  if (m) return m[1].length < 6 || (/労働金庫$/.test(m[1]) && !ROKIN.test(m[1])) ? null : { company: m[1], kind: "信金・信組" };
  if (/郵便局$/.test(s) && !/簡易|分室|内郵便|郵便局前|風/.test(s)) return { company: "日本郵便", kind: "郵便局" };
  return null;
}

const files = process.argv.slice(2).filter((a) => !a.startsWith("--"));
type Row = [string, string | null, number, number, number, number | null, number | null];
const pub: unknown[] = [], ten: Record<string, unknown> = {}, cnt: Record<string, number> = {}, ex: Record<string, string[]> = {};
const inc = (k: string, e: string) => { cnt[k] = (cnt[k] ?? 0) + 1; (ex[k] ??= []).push(e); };
const banks = new Map<string, number>(); const rows: [string, Row][] = files.flatMap((f) => Object.entries(J(f)) as [string, Row][]);
for (const [, r] of rows) { const u = user(r[0]); if (u && u.kind !== "郵便局") banks.set(u.company, (banks.get(u.company) ?? 0) + 1); }
for (const [cid, r] of rows) {
  const [name, b, lng, lat, m2] = r; if (m2 < 20 || /^(?:roof|garages?|shed|carport)$/.test(b ?? "")) continue;
  const osm = `https://www.openstreetmap.org/${cid}`, u = user(name) ?? sect(name) ?? legal(name) ?? shop(name, m2);
  if (u) { if (/銀行|信金/.test(u.kind) && banks.get(u.company)! < 2) continue; if (u.company === "中国銀行" && (lng < 131.5 || lng > 135.6)) continue; if (m2 < 40) continue; inc(u.kind, `${name}→${u.company}`); ten[cid] = { name, lng, lat, relations: [{ role: "operator", company: u.company, source_url: osm, note: `入居（支店・店舗）：地図の建物名「${name}」から。未確認` }] }; continue; }
  const e = establisher(name, lng, lat); if (!e) continue; inc(e.kind, `${name}→${e.body}`);
  pub.push({ cid, name, body: e.body, note: `建物名「${name}」から判定（${e.why}。未確認）`, url: osm, lng, lat, by: "建物名" });
}
console.log(cnt, "設置者", pub.length, "入居", Object.keys(ten).length);
for (const [k, v] of Object.entries(ex)) console.log("■", k, v.filter((_, i) => i % Math.ceil(v.length / 24) === 0).join(" / "));
if (process.argv.includes("--check")) {
  // 答え合わせ：すでに設置者・使っている会社が（建物名以外の資料で）分かっている建物に、同じ決まりを当てる
  const h = J("public/data/hints/index.json"), co = (i: number) => String(h.companies[i]?.[0] ?? h.companies[i]), r: Record<string, [number, number, string[]]> = {};
  const byName = new Set((J("data/ingest/public-facilities/relations.json").buildings as { cid: string; by: string }[]).filter((x) => x.by === "建物名").map((x) => x.cid));
  for (const [cid, v] of Object.entries(h.buildings) as [string, [string, string, number, number, number[][]]][]) {
    if (!v[0] || byName.has(cid) || v[2] == null) continue;
    const it = (v[4] ?? []).map((q) => [co(q[0]), JSON.stringify(h.roles[q[1]])]);
    const u = user(v[0]) ?? legal(v[0]) ?? shop(v[0], 800); const e = u ? null : establisher(v[0], v[2], v[3]); if (!u && !e) continue;
    const truth = it.filter((q) => (u ? /tenant|operator|owner/ : /設置者/).test(q[1])).map((q) => q[0].replace(/^research:|^jw:|^osm:/, "")).filter((t) => !/^Q\d+$/.test(t)); if (!truth.length) continue;
    const k = u?.kind ?? e!.kind, w = u?.company ?? e!.body, z = (r[k] ??= [0, 0, []]); z[1]++; if (truth.some((t) => N(t).includes(N(w)) || N(w).includes(N(t)))) z[0]++; else z[2].push(v[0] + "：判定 " + w + "／資料 " + truth.join("・"));
  }
  for (const [k, z] of Object.entries(r)) console.log("答え合わせ", k, z[0] + "/" + z[1], z[2].slice(0, 9).join(" ｜ "));
}
const onlyOut = process.argv.find((a) => a.startsWith("--out="))?.slice(6); // 敷地の名前から設置者を決めるとき用（site-inherit.mjs）
if (onlyOut) writeFileSync(onlyOut, JSON.stringify(Object.fromEntries((pub as { cid: string; body: string }[]).map((x) => [x.cid, x.body]))));
if (onlyOut) writeFileSync(onlyOut.replace(/\.json$/, "-co.json"), JSON.stringify(Object.fromEntries(Object.entries(ten as Record<string, { relations: { company: string }[] }>).map(([c, v]) => [c, v.relations[0].company]))));
if (process.argv.includes("--write")) { writeFileSync("data/ingest/public-facilities/names2.json", `{"license":"建物名は © OpenStreetMap contributors (ODbL)。市区町村の判定に国土数値情報（学校 P29・市町村役場等 P05、CC BY 4.0）","buildings":[\n${pub.map((x) => JSON.stringify(x)).join(",\n")}\n]}\n`); writeFileSync("data/focus/tenants/name-tenants.json", "{\n" + Object.entries(ten).map(([c, v]) => `${JSON.stringify(c)}:${JSON.stringify(v)}`).join(",\n") + "\n}\n"); }
