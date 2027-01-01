/**
 * 地図に当たらなかった施工実績を、今の建物名（法人・投資法人などの資料で増えた名前を含む）で当て直す（2027-01-01。通信なし・約1分）
 *   npx tsx scripts/focus/gc-names.ts [--write] [--show]   → data/focus/tenants/gc-names.json
 * 県・市は近くの公共施設・学校の市区町村コードで見る。階数は地図・国の3Dデータの高さで見る。
 * 条件ごとの確かさは、施工会社がすでに分かっている建物で「同じ会社になるか」を数えて出す。手順は docs/効率的な調べ方.md 2.43
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { floorsOf, nameVariants } from "./gc-rematch";
import { canonicalCompany } from "../../src/domain/companyName";
const W = "../re-corp-map-work/", J = (f: string) => JSON.parse(readFileSync(f, "utf8")), nfkc = (s: unknown) => String(s ?? "").normalize("NFKC").trim();
type Item = { company: string; title: string; url: string; pref: string; loc: string; year: string; scale: string; floorArea?: string; design: string; clients: string[]; builders: string[]; type: string; use?: string; extra?: string };
const X = J(process.env.BASE ?? W + "opendata/index-22.json") as { companies: [string, string][]; buildings: Record<string, [string, string, number, number, number[][]]> }, muni = J("public/data/muni.json") as Record<string, string>;
const G = 0.05, grid = new Map<string, [number, number, string][]>(), put = (x: number, y: number, c: string) => { const k = `${Math.floor(x / G)},${Math.floor(y / G)}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push([x, y, c]); };
for (const f of J(`${W}ksj/p29x/P29-23.geojson`).features) put(f.geometry.coordinates[0], f.geometry.coordinates[1], f.properties.P29_001);
for (const g of readdirSync(`${W}ksj/p05x`).filter((x) => x.endsWith(".geojson"))) for (const f of J(`${W}ksj/p05x/${g}`).features) put(f.geometry.coordinates[0], f.geometry.coordinates[1], f.properties.P05_001);
/** 近い5か所の市区町村名（境目の建物のため、1つに決めない） */
const places = (lng: number, lat: number) => { const o: [number, string][] = [], x = Math.floor(lng / G), y = Math.floor(lat / G); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const a of grid.get(`${x + i},${y + j}`) ?? []) o.push([Math.hypot((a[0] - lng) * 91, (a[1] - lat) * 111), a[2]]); return [...new Set(o.sort((a, b) => a[0] - b[0]).slice(0, 5).map((a) => muni[String(Number(a[1]))] ?? ""))]; };
const key = (s: string) => nameVariants(s, [])[0];
const by = new Map<string, Set<string>>(), pos = new Map<string, [number, number, string]>(), add = (n: string, c: string, lng: number, lat: number) => { if (!/^(way|relation)\//.test(c) || lng == null) return; for (const q of [n, n.replace(/[(（].*?[)）]/g, "")]) { const k = key(q); if (!k) continue; (by.get(k) ?? by.set(k, new Set()).get(k)!).add(c); } if (!pos.has(c)) pos.set(c, [lng, lat, n]); };
for (const [n, v] of Object.entries(J(W + "out/osm-name-index.json") as Record<string, { cid: string; lng: number; lat: number }[]>)) for (const b of v) add(n, b.cid, b.lng, b.lat);
for (const [c, b] of Object.entries(X.buildings)) if (b[0] && !/が入る建物|敷地内の棟/.test(b[0])) add(b[0], c, b[2], b[3]);
console.log("名前", by.size);
const PL = "public/data/plateau/", areas = J(PL + "index.json").areas as { key: string; bbox: number[] }[], pc = new Map<string, { heights?: Record<string, number>; floors?: Record<string, [number, number]> }>(), tags = J("data/curated/building-tags.json") as Record<string, [number | null, number | null]>;
const hf = (c: string): [number | null, number | null] => { const [x, y] = pos.get(c)!; let h = tags[c]?.[0] ?? null, f = tags[c]?.[1] ?? null; for (const a of areas) if (a.bbox[0] <= x && a.bbox[2] >= x && a.bbox[1] <= y && a.bbox[3] >= y) { let p = pc.get(a.key); if (!p) { p = existsSync(`${PL}${a.key}.json`) ? J(`${PL}${a.key}.json`) : {}; pc.set(a.key, p!); } const v = p!.heights?.[c]; if (v && v > 0 && v < 700) h = v; f ??= p!.floors?.[c]?.[0] ?? null; } return [h, f]; };
const KANTO = /^(東京都|神奈川県|埼玉県|千葉県|茨城県|栃木県|群馬県)/, RENOV = /改修|改築|増築|リニューアル|内装|耐震|外壁|外装|修繕|補強|保存|復原|復元|解体|連絡通路|デッキ|駐車場|駐輪場|コンバージョン|リノベ|設備|模様替|落下防止|対策工事|[ⅡⅢ二三2-9]期|オフィス移転/;
// 名前の一部が同じ棟（「○○生命 △△ビル」と「△△ビル」、「△△ビル」と「△△ビル東館」）。ビル・タワーなどの語を含む6文字以上だけ
const WORKS = J(process.argv.find((a) => /unmatched.*json$/.test(a)) ?? W + "gc-unmatched-1229.json") as Item[], FITOUT = /GOOD PLACE|エイムクリエイツ/, BW = /ビル|タワ|スクエア|プラザ|オフィス|ガデン|テラス|ゲト|本社|本店|会館|レジデンス|マンション/, titles = new Set(WORKS.flatMap((w) => nameVariants(w.title, w.clients ?? []))), part = new Map<string, Set<string>>();
for (const [k, v] of by) { if (k.length < 7 || !BW.test(k)) continue; for (let n = 6; n < k.length; n++) for (const q of [k.slice(0, n), k.slice(k.length - n)]) if (titles.has(q) && BW.test(q)) for (const c of v) (part.get(q) ?? part.set(q, new Set()).get(q)!).add(c); }
const partial = (w: Item) => { const o = new Set<string>(); for (const t of nameVariants(w.title, w.clients ?? [])) { for (const c of part.get(t) ?? []) o.add(c); if (BW.test(t)) for (let n = t.length - 1; n >= 6 && !o.size; n--) for (let i = 0; i + n <= t.length; i++) { const q = t.slice(i, i + n); if ((i === 0 || i + n === t.length) && BW.test(q) && by.has(q)) for (const c of by.get(q)!) o.add(c); } if (o.size) break; } return [...o]; };
const short = (s: string) => canonicalCompany(s.replace(/[(（].*/, "")), st: Record<string, number> = {}, inc = (k: string) => (st[k] = (st[k] ?? 0) + 1), acc: Record<string, { 同じ: number; ちがう: number; 新しく: number; うちビル: number }> = {}, out = new Map<string, { tier: string; w: Item; why: string }[]>(), bad: string[] = [], show: string[] = [];
for (const w of WORKS) {
  if (w.pref === "海外" || !/^新築/.test(w.type) || RENOV.test(w.title) || FITOUT.test(w.builders?.join() ?? "") || !w.builders?.length || !/^http/.test(w.url ?? "")) { inc("対象外"); continue; }
  let cs: string[] = [], vi = 0; for (const [i, v] of nameVariants(w.title, w.clients ?? []).entries()) if (by.has(v)) { cs = [...by.get(v)!]; vi = i; break; } let pt = ""; if (!cs.length) { cs = partial(w); pt = "・一部一致"; } if (!cs.length) { inc("名前なし"); continue; } if (cs.length > 300) { inc("多すぎる"); continue; }
  const loc = nfkc(w.loc).replace(/\s/g, ""), P = (/^(東京都|北海道|(?:京都|大阪)府|.{2,3}県)/.exec(nfkc(w.pref)) ?? /^(東京都|北海道|(?:京都|大阪)府|.{2,3}県)/.exec(loc))?.[1], city = loc.replace(/^(東京都|北海道|(?:京都|大阪)府|.{2,3}県)/, "").match(/^[^\d]{1,8}?[市区町村]/)?.[0];
  let fit = cs.filter((c) => { const p = places(pos.get(c)![0], pos.get(c)![1]); return P ? p.some((x) => x.startsWith(P) && (!city || x.includes(city))) : w.pref === "関東" ? p.some((x) => KANTO.test(x)) : w.pref === "関東外" ? p.some((x) => x && !KANTO.test(x)) : true; }); if (!fit.length) { inc("県・市がちがう"); continue; }
  const F = floorsOf(w.scale), info = new Map(fit.map((c) => { const [h, f] = hf(c); let s = 0; if (F) { if (f) s = Math.abs(f - F) <= (F >= 8 ? 1 : 0) ? 2 : Math.abs(f - F) >= 2 ? -1 : 0; if (h) { const ok = h >= F * 2.7 - 1 && h <= F * 5.5 + 6; s = !ok ? -1 : s || (F >= 4 ? 1 : 0); } } return [c, s] as const; }));
  if (fit.length > 1) { const g = fit.filter((c) => info.get(c)! > 0); if (g.length) fit = g; } const a = pos.get(fit[0])!; if (fit.some((c) => Math.hypot((pos.get(c)![0] - a[0]) * 91e3, (pos.get(c)![1] - a[1]) * 111e3) > 120)) { inc("離れて2棟以上"); continue; } if (fit.length > 1) { inc("同じ敷地に2棟以上"); continue; }
  const c = fit[0], s = info.get(c)!; if (s < 0) { inc("階数が合わない"); continue; }
  const tier = `${P ? (city ? "市まで" : "県まで") : "地方だけ"}・${s > 0 ? "階数が合う" : "階数不明"}・${cs.length === 1 ? "全国で1棟" : "同名あり"}${vi ? "・題名の一部" : ""}${pt}`, cur = (X.buildings[c]?.[4] ?? []).filter((q) => q[1] === 1).map((q) => short(X.companies[q[0]][1])), mine = w.builders.map(short), t = (acc[tier] ??= { 同じ: 0, ちがう: 0, 新しく: 0, うちビル: 0 });
  if (cur.length) { if (mine.some((m) => cur.some((x) => x.includes(m) || m.includes(x)))) t.同じ++; else { t.ちがう++; bad.push(`${tier} ${w.title}→${pos.get(c)![2]}: 今=${cur} 実績=${mine}`); } continue; }
  t.新しく++; if (/ビル|オフィス|本社|本店|タワー|センタ|スクエア|プラザ/.test(w.title)) t.うちビル++; (out.get(c) ?? out.set(c, []).get(c)!).push({ tier, w, why: `${city || P || "地方"}${s > 0 ? `・階数（地上${F}階）` : ""}` }); show.push(`${tier}|${w.title}|${loc || w.pref}|${w.year}|→${pos.get(c)![2]}|${places(a[0], a[1])[0]}|${mine}`);
}
console.log(st); console.table(acc); if (process.argv.includes("--show")) { console.log(bad.filter((_, i) => i % Math.ceil(bad.length / 25) === 0).join("\n")); console.log("----"); console.log(show.filter((_, i) => i % Math.ceil(show.length / 45) === 0).join("\n")); }
writeFileSync(W + "gc23/names.json", JSON.stringify([...out].map(([c, v]) => [c, pos.get(c), v])));
// --write：同名の棟がほかにもあって階数で見分けられないもの、地方しか分からない短い名前は使わない
if (process.argv.includes("--write")) {
  const T: Record<string, unknown> = {}; let skip = 0, multi = 0;
  for (const [c, v0] of out) { const v = v0.filter((x) => !/一部一致/.test(x.tier) && /* 当たりが約8割なので使わない */ !/階数不明・同名あり/.test(x.tier) && !(/^地方だけ・階数不明/.test(x.tier) && (key(x.w.title) ?? "").length < 7)); if (!v.length) { skip++; continue; } if (/^(?:物流|配送|流通|研修|研究|児童|消防活動総合|総合|コンベンション)?(?:センター|棟|会館|工場|倉庫)$/.test(nfkc(X.buildings[c]?.[0] || v[0].w.title))) { skip++; continue; }
    const sets = new Set(v.map((x) => x.w.builders.map(short).sort().join())); if (sets.size > 2) { multi++; continue; }
    const rel: { role: string; company: string; source_url: string; note: string }[] = []; for (const { w, why } of v) for (const g of w.builders) { const g1 = canonicalCompany(g).replace(/（旧：[^）]*）$/, ""); if (rel.some((r) => r.company === g1)) continue; rel.push({ role: "general_contractor", company: g1, source_url: w.url, note: `施工実績「${nfkc(w.title).replace(/<br\s*\/?>/g, " ").slice(0, 60)}」${/\d{4}/.test(w.year ?? "") ? `（${nfkc(w.year)}）` : ""}。建物の名前と所在地（${why}）から、この建物と判断。${w.extra && !/^改修/.test(w.extra) ? nfkc(w.extra).slice(0, 80) + "。" : ""}未確認` }); }
    const [lng, lat] = pos.get(c)!; T[c] = { name: X.buildings[c]?.[0] || nfkc(v[0].w.title).replace(/<br\s*\/?>/g, " ").replace(/^\(仮称\)/, "").replace(/(の?新築)?(工事|計画|事業)$|新築$/, "").trim(), lng: X.buildings[c]?.[2] ?? lng, lat: X.buildings[c]?.[3] ?? lat, checked_at: "2027-01-01", relations: rel }; }
  writeFileSync("data/focus/tenants/gc-names.json", "{\n" + Object.entries(T).map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n") + "\n}\n"); console.log("書き出し", Object.keys(T).length, "使わない", skip, multi);
}
