/**
 * BCS賞（日本建設業連合会。建築主・設計・施工・座標つき）→ 地図の建物（2027-01-01）
 *   npx tsx scripts/focus/award-match.ts → ../re-corp-map-work/opendata/award.json（merge-research.mjs の入力）と award.pos.json
 * 近く（約350m）に名前の合う建物があるときだけ。建築主は「開発」（建てた当時の発注者。今の所有者とは限らない）
 */
import { readFileSync, writeFileSync } from "node:fs";
import { TileLocator } from "../lib/locate";
const D = "../re-corp-map-work/opendata/", J = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const N = (s: string) => s.normalize("NFKC").toLowerCase().replace(/<br>/gi, "").replace(/[\s・･.,、。\-‐－―ー'’&()「」『』〈〉<>]/g, "").replace(/ヶ/g, "ケ").replace(/ビルディング|ビルヂング/g, "ビル");
const LEGAL = /(?:公益|一般)?(?:社団|財団)法人|独立行政法人|国立大学法人|学校法人|宗教法人|株式会社|有限会社|合同会社|新築工事|計画|再開発事業/g;
const split = (s: string) => s.normalize("NFKC").replace(/<br>/gi, "\n").replace(/㈱|\(株\)/g, "株式会社").split(/[\r\n＋+\/／、,;；]+|・(?=株式会社)|(?<=株式会社)・|\s{2,}/).map((x) => x.replace(/^(?:統括|基本設計|実施設計|設計|監理|監修|構造|設備|意匠|建築|施工|総合|共同企業体|JV)[:：]\s*/, "").replace(/\s+/g, "").replace(/(?:共同企業体|JV|特定建設工事共同企業体|建設共同企業体|ほか|他\d*社?)$/i, "").trim()).filter((x) => x.length >= 2);
const CO = /会社|設計|事務所|建設|工務店|組$|工業|コンサル|アトリエ|研究所|計画|大学|都$|道$|府$|県$|市$|省|庁|機構|公団|公社|協会|法人|銀行|生命|不動産|電鉄|鉄道|放送|新聞|製作所|ホテル|センター|財団|組合|局$|百貨店|商事|産業|製薬|電力|病院|学園|学院|区$|町$|村$|開発|ビル|地所|製鉄|自動車|電機|ホーム|グループ|アーキテク|デザイン|プランニング/;
const BAD = /代表|教授|研究室|氏$|^\(|:|：|実行委員|設計共同体|共同体$|チーム|建設委員会|設立準備/;
type I = { id: number; the_year: number; title: string; pref: string; address: string; client: string; architect: string; contractor: string; completion_date: string; location: string };
const items = Object.values(J(D + "bcs.json") as Record<string, I[]>).flat();
const tiles = await TileLocator.open("../re-corp-map-work/out/japan-buildings.pmtiles");
const out: Record<string, unknown> = {}, pos: Record<string, [number, number]> = {}, no: string[] = [], ex: string[] = []; let rel = 0, byPos = 0, z0 = 0, z1 = 0;
for (const x of items) {
  const [lat, lng] = (x.location ?? "").split(",").map(Number); if (!(lat > 20 && lng > 120)) { no.push(x.title); continue; }
  const t = N(x.title.replace(LEGAL, "")), near = await tiles.near(lng, lat, 580);
  let best: { cid: string; name: string } | null = null, sc = 0;
  for (const b of near) { if (!b.name) continue; const n = N(b.name.replace(LEGAL, "")); if (n.length < 3 || /駐車|門$|守衛|倉庫|エネルギー|別館|新館/.test(b.name) !== /駐車|門$|守衛|倉庫|エネルギー|別館|新館/.test(x.title)) continue; let s = 0; if (t !== n && t.startsWith(n) && /(?:図書館|体育館|講堂|棟|号館|会館|ホール|研究所|ラウンジ|食堂|寮|記念館)$/.test(t)) continue; if (n === t) s = 3; else if (n.length >= 4 && t.length >= 4 && (t.includes(n) || n.includes(t))) s = 1 + Math.min(n.length, t.length) / Math.max(n.length, t.length); s -= b.d / 4000; if (s > sc && s >= 1.45) (sc = s), (best = b as any); }
  // 名前で当たらないとき：座標が建物の中に入っていて、その建物に名前がなく、1980年以降の完成（建て替えの心配が少ない）
  const here = near.filter((b) => b.d === 0); if (best && here.length === 1) { z0++; if (here[0].cid === best.cid) z1++; }
  let pos1 = false; if (!best && here.length === 1 && !here[0].name && +(x.completion_date?.normalize("NFKC").match(/(\d{4})/)?.[1] ?? 0) >= 1980 && !/計画|団地|キャンパス|街区|タウン|公園|再開発|橋|ダム|通路|広場|増築|改修|御殿|群$/.test(x.title)) { best = { cid: here[0].cid, name: x.title.replace(/<[^>]+>/g, "").normalize("NFKC") }; pos1 = true; }
  if (!best) { no.push(x.title); continue; }
  const rs: { role: string; company: string; source_url: string; note: string }[] = [], url = `https://www.nikkenren.com/kenchiku/bcs/detail.html?ci=${x.id}`, y = x.completion_date?.normalize("NFKC").match(/(\d{4})/)?.[1];
  for (const [role, s, w] of [["developer", x.client, "建築主（建てた当時の発注者。今の所有者とは限らない）"], ["designer", x.architect, "設計"], ["general_contractor", x.contractor, "施工"]] as const) for (const c of new Set(split(s ?? ""))) if (CO.test(c) && !BAD.test(c) && c.length <= 30) { rs.push({ role, company: c.replace(/(?<=.{2})一級建築士事務所$/, ""), source_url: url, note: `BCS賞（${x.the_year}年、日本建設業連合会）の${w}${y ? `。${y}年完成` : ""}${pos1 ? "。掲載の座標の位置で対応・未確認" : ""}` }); rel++; }
  if (!rs.length) continue; if (pos1) byPos++; out[best.cid] = { name: best.name, relations: rs }; pos[best.cid] = [lng, lat]; ex.push(`${x.title}→${best.name}｜${rs.map((r) => r.company).join("・")}`);
}
await tiles.close(); writeFileSync(D + "award.json", JSON.stringify(out)); writeFileSync(D + "award.pos.json", JSON.stringify(pos));
const h = J("public/data/hints/index.json").buildings; console.log({ 受賞作: items.length, 当たり: Object.keys(out).length, 関係: rel, 会社情報のなかった建物: Object.keys(out).filter((c) => !h[c]).length, 当たらない: no.length, 位置で当てた: byPos, 位置の答え合わせ: `${z1}/${z0}` });
const bad = ex.filter((e) => { const [a, b] = e.split("｜")[0].split("→"); return N(a) !== N(b); }); console.log("名前が少し違うもの", bad.length, bad.filter((_, i) => i % Math.ceil(bad.length / 24) === 0).join("\n"));
