/**
 * 環境の登録・認証の一覧（ZEBリーディング・オーナー＝SII、ABINC認証＝いきもの共生事業推進協議会）→ 地図の建物（2027-01-01）
 *   npx tsx scripts/focus/cert-join.ts → ../re-corp-map-work/opendata/cert.json（merge-research.mjs の入力）と cert.pos.json
 * 同じ都道府県（ABINCは同じ市区町村）に同じ名前の建物が1つだけのときだけ。ZEBは「所有者」（登録の時点）、ABINCは「開発」（認証の申請者）
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
const D = "../re-corp-map-work/opendata/";
const LEG = /(?:株式|有限|合同)会社|(?:社会福祉|医療|学校|一般社団|公益財団|一般財団|公益社団|独立行政)法人(?:社団|財団)?|\((?:仮称|株|有|旧)\)|新築工事|改修工事|新築計画|ZEB化?|計画$/g;
const N = (s: string) => s.normalize("NFKC").replace(/〔|［|【/g, "(").replace(LEG, "").toLowerCase().replace(/[\s・･.,、。\-‐－―ー'’&()「」『』]/g, "").replace(/ビルディング|ビルヂング/g, "ビル").replace(/新(?=本?庁舎|社屋|本社)/g, "").replace(/ヶ/g, "ケ").replace(/新築$|改修$/, "");
type B = { cid: string; name: string; lng: number; lat: number; has: boolean };
const ix = new Map<string, B[]>();
const add = (cid: string, name: string, lng: number, lat: number, has: boolean) => { if (!name || lng == null) return; const k = N(name); if (k.length < 3) return; (ix.get(k) ?? ix.set(k, []).get(k)!).push({ cid, name, lng, lat, has }); };
const h = J("public/data/hints/index.json").buildings;
for (const [c, v] of Object.entries<any>(h)) add(c, v[0], v[2], v[3], true);
for (const i of [1, 2, 3]) for (const [c, v] of Object.entries<any>(J(`${D}nr${i}.json`))) if (!h[c]) add(c, v[0], v[2], v[3], false);
const code = (b: B) => near(b.lng, b.lat)[0]?.c;
const out: Record<string, any> = {}, pos: Record<string, [number, number]> = {}, ex: string[] = [], st: Record<string, number> = {};
const inc = (k: string) => (st[k] = (st[k] ?? 0) + 1);
function hit(kind: string, title: string, area: (c: string) => boolean, rel: { role: string; company: string; source_url: string; note: string }[]) {
  inc(kind + " 全部"); if (!rel.length) return;
  const k = N(title), m = (ix.get(k) ?? []).filter((b) => { const c = code(b); return c && area(c); });
  // 同じ敷地の棟（200m以内）は1つと数える
  const far = m.some((b) => Math.hypot((b.lng - m[0].lng) * 91000, (b.lat - m[0].lat) * 111000) > 200);
  if (!m.length) return; if (far || (m.length > 1 && m.length > 3)) { inc(kind + " 同名で保留"); return; }
  const b = m.find((x) => x.has) ?? m[0]; if (/^(?:本社|本館|新?庁舎|事務所|管理棟|体育館|工場|倉庫)$/.test(k)) return;
  inc(kind + " 当たり"); if (!b.has) inc(kind + " 会社情報のなかった建物");
  (out[b.cid] ??= { name: b.name, relations: [] }).relations.push(...rel); pos[b.cid] = [b.lng, b.lat]; ex.push(`${kind} ${title}→${b.name}｜${rel.map((r) => r.company).join("・")}`);
}
const csv = readFileSync(D + "zeb.csv", "utf8").replace(/^\ufeff/, "").split(/\r?\n/).slice(1).filter(Boolean).map((l) => [...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"|"$/g, "").replace(/""/g, '"')));
for (const r of csv) {
  const [, name, pref] = r, orgs = r[13].normalize("NFKC").replace(/\s+/g, " ").trim().split(/[\/、,;]| (?=.{2,}(?:会社|法人))/).map((x) => x.trim().replace(new RegExp(`^${pref}(?=.+[市町村区]$)`), "")).filter((x) => x.length >= 2 && !/代表|理事長|市長|個人/.test(x));
  hit("ZEB", name, (c) => prefOf(c) === pref, orgs.map((company) => ({ role: "owner", company, source_url: "https://sii.or.jp/zeb/leading_owner/search/example/", note: `ZEBリーディング・オーナー一覧（環境共創イニシアチブ、登録番号${r[0]}）のオーナー` })));
}
const html = readFileSync(D + "abinc.html", "utf8"), pick = (s: string, c: string) => s.match(new RegExp(`class="${c}"[^>]*>([\\s\\S]*?)<`))?.[1].replace(/&amp;/g, "&").trim() ?? "";
for (const li of html.split('<li class="c_introduction">').slice(1)) {
  const place = pick(li, "is_place"), ver = li.match(/is_introduction_tag[^>]*>([^<]*)/)?.[1] ?? "";
  const orgs = pick(li, "is_company").normalize("NFKC").split(/[\/、,・](?=.{2,})/).map((x) => x.trim()).filter((x) => /会社|法人|組合|機構|公社|大学|[都道府県市区町村]$/.test(x) && !/再開発組合/.test(x));
  hit("ABINC", pick(li, "is_name"), (c) => { const f = prefOf(c), t = cityOf(c); return place.includes(f) && (!t || place.includes(t) || place === f); }, orgs.map((company) => ({ role: "developer", company, source_url: "https://abinc.or.jp/search/", note: `ABINC認証（${ver}・${pick(li, "is_data")}、いきもの共生事業推進協議会）の申請者` })));
}
writeFileSync(D + "cert.json", JSON.stringify(out)); writeFileSync(D + "cert.pos.json", JSON.stringify(pos)); console.log(st); console.log(ex.filter((_, i) => i % Math.ceil(ex.length / 30) === 0).join("\n"));
