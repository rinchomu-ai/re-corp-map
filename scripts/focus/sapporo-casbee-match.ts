/**
 * 名古屋市・福岡市の CASBEE 届出一覧（建築名称・建築場所・届出者＝建築主・設計者）を全国の建物の形に当てる。
 *   入力：../re-corp-map-work/casbee/{nagoya,fukuoka}.json   出力：data/focus/pending/casbee-cities.json
 * 建築場所は地番なので、名前が近い建物にだけ確認扱い。名前のない建物は階数が合うときだけ「未確認（位置だけで対応）」。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Geocoder, TileLocator, nameSimilarity } from "../lib/locate";
const ROOT = join(import.meta.dirname, "..", "..");
const W = join(ROOT, "..", "re-corp-map-work");
const CITIES: Record<string, string> = { sapporo: "北海道札幌市" };
const CORP = /株式会社|有限会社|合同会社|合資会社|\(株\)|（株）|㈱|法人|組合|公社|公団|協会|銀行|金庫|信託|生協|機構|大学|学園|ホールディングス|不動産|リート|投資|名古屋市|愛知県|独立行政法人/;
function company(s: string): string | null {
  let t = (s ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!t || t.includes("非公表")) return null;
  t = t.replace("(株)", "株式会社").replace("(有)", "有限会社");
  // 「会社名 部署 役職 氏名」→ 会社名（法人格の語までで切る）
  const m = t.match(/^(.*?(?:株式会社|有限会社|合同会社|合資会社|学校法人|医療法人|社会福祉法人|宗教法人|財団法人|社団法人|一般財団法人|一般社団法人|公益財団法人|公益社団法人|独立行政法人|[^ ]+組合)[^ ]*|[^ ]*(?:株式会社|有限会社)\S*)/);
  let c = (m ? m[1] : t.split(" ")[0]).trim();
  if (!c || c.length > 40 || !CORP.test(c)) return null;
  if (/^札幌市長|^北海道知事/.test(c)) return null;
  return c;
}
(async () => {
  const geo = new Geocoder(join(W, "geocode-casbee-sapporo.json"));
  const tiles = await TileLocator.open(join(W, "out", "japan-buildings.pmtiles"));
  const res: Record<string, any> = {};
  const st = { total: 0, owner: 0, geo: 0, bld: 0, named: 0, pos: 0 };
  for (const city of Object.keys(CITIES)) for (const r of JSON.parse(readFileSync(join(W, "casbee", city + ".json"), "utf8"))) {
    const own = company(r.owner);
    if (!own) continue;
    st.owner++;
    const place = r.place.normalize("NFKC").replace(/の一部|外.*$|ほか.*$/g, "").replace(/[、,，・].*$/, "").replace(/\s+/g, "").replace(/番.*$/, "番");
    const c = await geo.locate(CITIES[city] + place);
    if (!c) continue;
    st.geo++;
    const near = (await tiles.near(c[0], c[1], 100)).filter((b) => b.d < 100);
    const nm = (r.name as string).normalize("NFKC").replace(/[（(]仮称[)）]|新築工事|新築計画|計画/g, "");
    const fl = Number(((r.floors ?? "") as string).match(/地上(\d+)/)?.[1]);
    let hit = near.find((b) => b.name && nameSimilarity(nm, b.name) >= 0.6);
    let sure = !!hit;
    if (!hit) {
      const b0 = near.find((b) => b.d === 0 && !b.name && (!fl || !b.levels || Math.abs(b.levels - fl) <= 1) && (b.levels || b.height));
      if (b0) hit = b0;
    }
    if (!hit) continue;
    st.bld++; sure ? st.named++ : st.pos++;
        const e = (res[hit.cid] ??= { name: hit.name ?? nm, relations: [], unknown: [] });
    const base = `${"CASBEE札幌（建築物環境配慮制度の公表）"} 届出一覧の建築主（届出者）。届出の建築名称: ${r.name}`;
    const note = sure ? base : "未確認（位置だけで対応）。" + base;
    const add = (role: string, company: string, n: string) => { if (!e.relations.some((x: any) => x.company === company && x.role === role)) e.relations.push({ role, company, source_url: r.src, note: n }); };
    add("developer", own, note);
    const dz = company(r.designer);
    if (dz) add("designer", dz, "設計者（届出者欄）。" + note);
  }
  geo.save();
  writeFileSync(join(ROOT, "data", "focus", "pending", "sapporo-casbee.json"), JSON.stringify(res, null, 1));
  console.log(st, "建物", Object.keys(res).length, "関係", Object.values(res).reduce((a: number, e: any) => a + e.relations.length, 0));
  await tiles.close();
})();
