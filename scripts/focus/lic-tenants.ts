/**
 * 公的な名簿（営業許可・台帳・登録簿）の「住所のビル名」→ 地図の建物に入居を付ける（2027-01-01）
 *   npx tsx scripts/focus/lic-tenants.ts → data/focus/tenants/lic-tenants.json
 * 入力：東京都オープンデータの営業許可・台帳（tlic/）、登録支援機関登録簿、金融庁の登録業者一覧（meibo/）
 * 同じ市区町村に同じ名前の建物が1つ（200m以内の棟は1つと数える）のときだけ。座標があれば150m以内も条件。営業者が個人のものは入れない
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BRAND_CO, NAME_BRAND_CO } from "../lib/shop-brands";
// @ts-expect-error 型のない部品
import { sheets } from "./public-lists/xlsx.mjs";
const J = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const W = "../re-corp-map-work/ksj";
const PREFS = "北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県".split(" ");
const muni = J("public/data/muni.json") as Record<string, string>;
const prefOf = (c: string) => PREFS[+c.slice(0, 2) - 1];
const cityOf = (c: string) => { const f = muni[c.replace(/^0/, "")]; if (!f) return null; const p = prefOf(c); let s = f.startsWith(p) ? f.slice(p.length) : f; if (p !== "東京都") s = s.replace(/^(.+?市).+区$/, "$1"); return s.replace(/^.+郡(?=.+[町村]$)/, ""); };
const G = 0.05, grid = new Map<string, [number, number, string][]>();
const put = (lng: number, lat: number, code: string) => { const k = `${Math.floor(lng / G)},${Math.floor(lat / G)}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push([lng, lat, code]); };
for (const f of J(join(W, "p29x/P29-23.geojson")).features) put(f.geometry.coordinates[0], f.geometry.coordinates[1], f.properties.P29_001);
for (const g of readdirSync(join(W, "p05x")).filter((x) => x.endsWith(".geojson"))) for (const f of J(join(W, "p05x", g)).features) put(f.geometry.coordinates[0], f.geometry.coordinates[1], f.properties.P05_001);
const near = (lng: number, lat: number) => { const o: { c: string; d: number }[] = []; const x = Math.floor(lng / G), y = Math.floor(lat / G); for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) for (const a of grid.get(`${x + i},${y + j}`) ?? []) o.push({ c: a[2], d: Math.hypot((a[0] - lng) * 91, (a[1] - lat) * 111) }); return o.sort((a, b) => a.d - b.d); };
const D = "../re-corp-map-work/opendata/", OUT = "data/focus/tenants/lic-tenants.json";
const pc = (t: string) => { const o: string[][] = []; let r: string[] = [], c = "", q = false; for (let i = 0; i < t.length; i++) { const h = t[i]; if (q) { if (h === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += h; } else if (h === '"') q = true; else if (h === ",") { r.push(c); c = ""; } else if (h === "\n") { r.push(c.replace(/\r$/, "")); o.push(r); r = []; c = ""; } else c += h; } if (c || r.length) { r.push(c); o.push(r); } return o; };
type L = { org: string; shop?: string; city: string; bld: string; lng?: number; lat?: number; url: string; src: string; hotel?: boolean };
const K = (s: string) => s.normalize("NFKC").replace(/[〜~]/g, "").trim();
/** 住所の番地より後ろ */
const tail = (a: string) => { const s = K(a).replace(/[\r\n]+/g, " ").replace(/(?<=\d)[‐－―−ー─–—](?=\d)/g, "-"); const m = s.match(/^\D*?(?:[一二三四五六七八九十]+(?:丁目|条)|\d)[\d\-丁目条番地号の割一二三四五六七八九十北南東西]*(?:号|番地?)?\s*(.*)$/); return m?.[1] ?? ""; };
/** 階・部屋番号を外したビル名 */
const bld = (s: string) => { let t = K(s).replace(/^[\s,、・\-]+/, "").replace(/\(.*?\)/g, " "); t = t.replace(/(?:地下|地上|B|第)?\s*[\d一二三四五六七八九十,、・~\-]+\s*(?:階|F(?![a-z])|号室|室|号(?!館|棟)).*$/i, "").replace(/\s+[A-Z]?-?\d[\dA-Z\-]*$/i, "").replace(/(?<=[^\d\s])\d{3,4}$/, "").replace(/\s*(?:地下|内|他)$/, ""); return t.trim(); };
const N = (s: string) => K(s).toLowerCase().replace(/[\s・･.,、。\-‐－―ー'’&()「」『』]/g, "").replace(/ビルディング|ビルヂング|building|bldg/g, "ビル").replace(/ヶ/g, "ケ");
const org = (s: string) => { let t = K(s).replace(/\(株\)|㈱/g, "株式会社").replace(/\(有\)|㈲/g, "有限会社").replace(/\s*(?:代表|取締役|理事長|代理人|支配人).*$/, "").replace(/\s+/g, " ").trim(); if (!/会社|法人|組合|協会|機構|公社|財団|連合会/.test(t) || t.length > 40 || t.length < 4) return null; const p = t.split(" "); if (p.length > 1 && /会社$|法人$/.test(p[0])) t = p.join(""); else t = p.filter((x, i) => i === 0 || !/^[一-龥]{1,3}$/.test(x)).join(p.length > 1 && /^[A-Za-z]/.test(p[1]) ? " " : ""); return /行政書士|司法書士|社会保険労務士|税理士|弁護士|公証/.test(t) && !/法人/.test(t) ? null : t; };
const list: L[] = [];
const VCO = /^株式会社ロッテ$|ベンディング|ベンダー|コカ・コーラ|自販|ダイドー|アペックス/;
const VEND = /自動販売機|自販機|臨時|露店|仮設|自動車(?:営業|による)|キッチンカー|移動|催事|行商|給食/;
/** 営業者の欄がない・個人のとき、店の名前（チェーン）から会社を引く。「ブランド＋○○店」か、ブランド名そのものだけ */
const BR = Object.entries({ ...BRAND_CO, ...NAME_BRAND_CO }).map(([b, c]) => [N(b), c] as const).filter(([b]) => b.length >= 3).sort((a, b) => b[0].length - a[0].length);
const brand = (n: string) => { const t = N(n ?? "").replace(/^(?:株式会社|有限会社)/, ""); for (const [b, c] of BR) if (t.startsWith(b)) { const r = t.slice(b.length); return !r || /^.{1,16}店$/.test(r) ? c : null; } return null; };
for (const m of J(D + "tlic/meta.json") as { title: string; org: string; page: string; file: string; m: string }[]) {
  const rows = pc(readFileSync(D + m.file, "utf8")), H = rows[0].map((x) => x.trim()), at = (r: RegExp) => H.findIndex((x) => r.test(x));
  const iO = at(/^(?:営業者氏名|営業者名|営業者_?名称|申請者|法人名|開設者)/), iN = at(/^(?:施設名称|名称|営業所名称|屋号)$/), iB = at(/方書|建物名/), iA = at(/連結表記|^施設所在地$|営業所所在地|^所在地$/), iX = at(/^経度|_?経度$/), iY = at(/^緯度|_?緯度$/), iC = at(/^(?:許可満了日|廃業年月日|廃止)/);
  if (iN < 0) { console.log("名前の列なし", m.org, m.title); continue; }
  for (const r of rows.slice(1)) { if (VEND.test(r.join(" "))) continue; const o = org(r[iO] ?? "") ?? brand(r[iN] ?? ""); if (!o) continue; if (iC >= 0 && /^20\d\d/.test(r[iC]) && r[iC] < "2024" && !/満了/.test(H[iC])) continue; const b = bld(r[iB] ?? "") || bld(tail(r[iA] ?? "")); const lng = +r[iX], lat = +r[iY]; list.push({ org: o, shop: r[iN], city: "東京都" + m.org, bld: b, ...(lng > 120 && lat > 20 ? { lng, lat } : {}), url: m.page, src: `${m.org}「${m.title.slice(0, 24)}」（${String(m.m).slice(0, 7)}時点・東京都オープンデータ）`, hotel: /旅館/.test(m.title) }); }
}
const dec = (b: Buffer) => { let s = b[0] === 0xff && b[1] === 0xfe ? new TextDecoder("utf-16le").decode(b) : b.toString("utf8"); const u = s.split("\ufffd").length; if (u > 20) s = new TextDecoder("shift_jis").decode(b); return s.replace(/^\ufeff/, ""); };
const PRE: Record<string, string> = { "保健福祉部（保健所）": "栃木県宇都宮市", 福井県: "福井県", 富山県: "富山県", 静岡県: "静岡県", 山口県: "山口県", 長野県: "長野県", 徳島県: "徳島県", 千葉県: "千葉県", 下関市: "山口県下関市", 岐阜市: "岐阜県岐阜市", "岐阜県 健康福祉部": "岐阜県" };
for (const m of [...J(D + "nlic/meta.json"), ...J(D + "plic/meta.json")] as { title: string; org: string; page: string; file: string; y: number | null; m: string }[]) {
  const b = readFileSync(D + m.file); let tabs: string[][][]; try { tabs = b[0] === 0x50 && b[1] === 0x4b ? [...sheets(b)].map((w: any) => (Array.isArray(w) ? w : w.rows).map((r: any) => [...r].map((x) => String(x ?? "")))) : [pc(dec(b))]; } catch { console.log("読めない", m.org, m.title); continue; }
  const c = (x: string) => x.normalize("NFKC").replace(/[\s]/g, ""), RN = /^(?:営業施設名称(?:、屋号又は商号|1)?|施設_?名称(?:\(屋号・商号\))?1|施設_?名称?|営業所_?名称?|営業施設名称|名称|屋号(?:\(漢字\))?)$/, RA = /^(?:営業施設所在地|(?:施設|営業所)?所在地1|施設_?所在地|営業所_?所在地|営業所在地|営業所住所|営業所|所在地住所|所在地_連結表記|施設住所|所在地)$/, RO = /^(?:申請者_申請者名|法人名称?|営業者_?(?:氏名|名称?)?|申請者_?(?:氏名|名称?)?(?:\(漢字\))?|開設者_?(?:氏名|名称?)?|設置者(?:氏名|名)?)$/;
  for (const rows of tabs) { const h = rows.slice(0, 12).findIndex((r) => r.some((x) => RN.test(c(x))) && r.some((x) => RA.test(c(x)))); if (h < 0) { console.log("見出しなし", m.org, m.title.slice(0, 16), (rows[0] ?? []).slice(0, 8).join("/").slice(0, 80)); continue; }
    const H = rows[h].map(c), at = (r: RegExp) => H.findIndex((x) => r.test(x)), iN = at(RN), iA = at(RA), iO = at(RO), iB = at(/^(?:営業施設方書|(?:施設|営業所)?所在地2|施設_?方書|施設気付|方書|建物名.*)$/), iX = at(/^(?:施設.*)?経度$/), iY = at(/^(?:施設.*)?緯度$/), iP = at(/^市区町村名$/);
    for (const r of rows.slice(h + 1)) { if (VEND.test(r.join(" "))) continue; const o = org(r[iO] ?? "") ?? brand(r[iN] ?? ""); if (!o || !r[iA]) continue; let a = K(r[iA]).replace(/\s/g, ""); const pre = PRE[m.org]; if (!pre) continue; const pf = pre.slice(0, 3); if (iP >= 0 && r[iP] && !a.includes(r[iP])) a = r[iP] + a; if (!a.startsWith(pf)) a = pf + a; if (pre.length > 3 && !a.includes(pre.slice(3))) a = pre + a.slice(3); const lng = +r[iX], lat = +r[iY];
      list.push({ org: o, shop: r[iN], city: a, bld: bld(r[iB] ?? "") || bld(tail(K(r[iA]))), ...(lng > 120 && lat > 20 ? { lng, lat } : {}), url: m.page ?? "https://search.ckan.jp/", src: `${m.org}「${m.title.slice(0, 26)}」`, hotel: /旅館|ホテル|興行/.test(m.title) }); } } }
const cityIn = (a: string) => { const s = K(a).replace(/\s/g, ""); const p = PREFS.find((x) => s.startsWith(x)); return p ? s : null; };
const meibo = (f: string, name: RegExp, addr: RegExp, src: string, url: string) => { let n = 0; for (const w of sheets(readFileSync(D + "meibo/" + f))) { const rows: string[][] = Array.isArray(w) ? w : w.rows; const h = rows.findIndex((r) => [...r].some((x) => name.test(String(x ?? "").trim())) && [...r].some((x) => addr.test(String(x ?? "").trim()))); if (h < 0) continue; const c = [...rows[h]].map((x) => String(x ?? "").replace(/\s/g, "")), a = c.findIndex((x) => name.test(x)), b = c.findIndex((x) => addr.test(x)); for (const r of rows.slice(h + 1)) { const o = org(r[a] ?? ""), s = cityIn(r[b] ?? ""); if (o && s) { list.push({ org: o, city: s, bld: bld(tail(r[b])), url, src }); n++; } } } return n; };
const shien = [...sheets(readFileSync(D + "meibo/shien.xlsx"))][0]; for (const r of (Array.isArray(shien) ? shien : shien.rows).slice(6) as string[][]) { if (!/登/.test(r[0] ?? "")) continue; const o = org(r[2] ?? ""); const as = [...r].filter((x) => typeof x === "string" && PREFS.some((p) => x.startsWith(p))); if (o) for (const a of new Set(as)) list.push({ org: o, city: cityIn(a)!, bld: bld(tail(a)), url: "https://www.moj.go.jp/isa/applications/ssw/nyuukokukanri07_00205.html", src: "登録支援機関登録簿（出入国在留管理庁）" }); }
// 監理団体の一覧（外国人技能実習機構）は利用条件を確かめられなかったので使わない
for (const f of readdirSync(D + "meibo").filter((x) => x.startsWith("fsa_") && x.endsWith(".xlsx") && !/dairi_e/.test(x))) try { meibo(f, /名$|名称$|商号/, /所在地$|住所$/, "免許・登録等を受けている事業者一覧（金融庁）", "https://www.fsa.go.jp/menkyo/menkyo.html"); } catch { console.log("読めない", f); }
const by: Record<string, number> = {}; for (const x of list) { const k = x.src.replace(/「.*/, ""); by[k] = (by[k] ?? 0) + 1; } console.log("名簿の件数", list.length, by, "ビル名あり", list.filter((x) => N(x.bld).length >= 3).length);
type B = { cid: string; name: string; lng: number; lat: number; has: boolean; city?: string };
const want = new Set(list.flatMap((x) => [N(x.bld), N(x.shop ?? "")]).filter((k) => k.length >= 3)), ix = new Map<string, B[]>(), H = J("public/data/hints/index.json"), old = (() => { try { return J(OUT); } catch { return {}; } })();
const co = (s: string) => N(s).replace(/株式会社|有限会社|合同会社/g, "");
const mine = (c: string, n: string) => old[c]?.relations.some((r: any) => co(r.company) === co(n));
const add = (cid: string, name: string, lng: number, lat: number, has: boolean) => { const k = N(name ?? ""); if (!want.has(k) || lng == null) return; (ix.get(k) ?? ix.set(k, []).get(k)!).push({ cid, name, lng, lat, has }); };
for (const [c, v] of Object.entries<any>(H.buildings)) add(c, v[0], v[2], v[3], !old[c] || v[4].some((r: number[]) => !mine(c, H.companies[r[0]][1])));
for (const i of [1, 2, 3]) for (const [c, v] of Object.entries<any>(J(`${D}nr${i}.json`))) if (!H.buildings[c]) add(c, v[0], v[2], v[3], false);
const city = (b: B) => (b.city ??= (() => { const c = near(b.lng, b.lat)[0]?.c; return c ? prefOf(c) + (cityOf(c) ?? "") : "?"; })());
const GEN = /^(?:本社|本館|新館|別館|店舗|事務所|会館|本店|ビル|マンション|コーポ|ハイツ|[\da-z]+)$/;
const m2 = (a: { lng: number; lat: number }, b: { lng: number; lat: number }) => Math.hypot((a.lng - b.lng) * 91000, (a.lat - b.lat) * 111000);
const out: Record<string, any> = {}, st: Record<string, number> = {}; const inc = (k: string) => (st[k] = (st[k] ?? 0) + 1); const ds: number[] = [], ex: string[] = [];
for (const x of list) {
  if (VCO.test(x.org)) { inc("自販機の会社"); continue; }
  const find = (k: string) => (k.length < 3 || GEN.test(k) ? [] : (ix.get(k) ?? []).filter((b) => x.city.includes(city(b))));
  let c0 = find(N(x.bld)), own = false; if (!c0.length && N(x.shop ?? "").length >= 4) (c0 = find(N(x.shop!)).filter((b) => x.hotel || !/病院|医院|クリニック|学校|小$|中$|園$|大学|高校|役所|役場|庁舎|センター|会館|公民館|ホーム|苑|寮|工場|研究所|本社|マンション|タワー|コート|ハイツ|レジデンス|団地|駅|体育館|プール|ビル/.test(b.name))), (own = c0.length > 0);
  if (!c0.length) { inc(N(x.bld).length < 3 ? "ビル名なし・店名も地図にない" : "地図にない"); continue; }
  if (c0.some((b) => m2(b, c0[0]) > 200)) { inc("同じ市区町村に同名"); continue; }
  const b = c0.sort((p, q) => +q.has - +p.has)[0];
  if (x.lng) { const d = m2(b, x as any); ds.push(d); if (d > 150) { inc("座標が遠い"); continue; } }
  const cur = H.buildings[b.cid]?.[4]?.map((r: number[]) => co(H.companies[r[0]][1])) ?? []; const o = (out[b.cid] ??= { name: b.name, lng: b.lng, lat: b.lat, checked_at: "2027-01-01", relations: [] });
  if ((cur.includes(co(x.org)) && !mine(b.cid, x.org)) || o.relations.some((r: any) => co(r.company) === co(x.org))) { inc("もうある会社"); continue; }
  if (o.relations.length >= 40) continue;
  const shop = x.shop && co(x.shop) !== co(x.org) ? `「${K(x.shop).slice(0, 40)}」` : "";
  o.relations.push({ role: "operator", company: x.org, source_url: x.url, note: own && x.hotel ? `運営：${x.src}の営業者。名前と市区町村で対応・未確認` : `入居（${x.shop ? "店舗" : "事務所"}）${shop}：${x.src}の${own ? "店の名前" : "住所のビル名"}で対応・未確認` }); inc("足す"); if (own) inc(x.hotel ? "足す（宿・劇場の名前）" : "足す（店の名前）"); if (!b.has) inc("足す（会社情報のなかった建物の分）"); if (ex.length < 4000) ex.push(`${b.name}｜${x.org}${shop}`);
}
for (const c of Object.keys(out)) if (!out[c].relations.length) delete out[c];
writeFileSync(OUT, "{\n" + Object.entries(out).map(([c, v]) => JSON.stringify(c) + ":" + JSON.stringify(v)).join(",\n") + "\n}\n");
ds.sort((a, b) => a - b); console.log(st, "建物", Object.keys(out).length, "うち会社情報なし", Object.keys(out).filter((c) => !H.buildings[c] || (old[c] && H.buildings[c][4].length <= old[c].relations.length)).length, "座標のずれ 中央", ds[ds.length >> 1]?.toFixed(0), "150m以内", (ds.filter((d) => d <= 150).length / ds.length).toFixed(3));
console.log(ex.filter((_, i) => i % Math.ceil(ex.length / 40) === 0).join("\n"));
