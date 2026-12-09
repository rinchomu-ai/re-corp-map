/**
 * 大阪市の大店立地法 届出一覧（to20260930.pdf を pdftotext した txt）→ 地図の建物に当てて pending に出す。
 *   npx tsx scripts/focus/osaka-daiten.ts   → data/focus/pending/osaka-daiten.json
 * 設置者（店舗を設置する法人）は「運営」とする。所在地は地番／住居表示。名前が近い建物は確認扱い、名前のない建物は階数不問で
 * 「未確認（位置だけで対応）」（大型店は階数が小さいことが多いため）。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Geocoder, TileLocator, nameSimilarity } from "../lib/locate";
const ROOT = join(import.meta.dirname, "..", "..");
const W = join(ROOT, "..", "re-corp-map-work");
const SRC = "https://www.city.osaka.lg.jp/keizaisenryaku/cmsfiles/contents/0000373/373985/to20260930.pdf";
const DATE = String.raw`[HRS]\d+\.\d+\.\d+`;
const stores = new Map<string, any>();
for (const l of readFileSync(join(W, "osaka", "daiten-20260930.txt"), "utf8").split(/\r?\n/)) {
  const m = l.match(/^(\d\d-\d+)\s+(\d\d-\d+)\s+\S+\s+(\S+)\s+\S+\s+\S+\s+\S\s+(.+)$/);
  if (!m) continue;
  const ward = m[3];
  const rest = m[4];
  const w = rest.match(new RegExp(String.raw`^(.*?)\s+(${ward}区\S*.*?)\s+(?:[\d,]+\s+)?(?:${DATE})\s+(?:${DATE})?\s*(.*)$`));
  if (!w) continue;
  let name = w[1].trim(), addr = w[2].split(/\s{2,}/)[0].trim();
  const tail = w[3];
  const t2 = tail.normalize("NFKC").replace(/\((株式会社|有限会社|合同会社)\)\s*([^\s、()]+)/g, "$1$2").replace(/([^\s、()]+?)\((株式会社|有限会社|合同会社)\)/g, "$2$1").replace(/\(株\)/g, "株式会社").replace(/㈱/g, "株式会社").replace(/株式会社式会社/g, "株式会社");
  const o = t2.match(/((?:株式会社|有限会社|合同会社)[^\s、]+|[^\s、]+(?:株式会社|有限会社|合同会社|組合|銀行|公社)|学校法人[^\s、]+|医療法人[^\s、]+)/);
  const owner = (o?.[1] ?? "");
  const key = m[2];
  const prev = stores.get(key);
  stores.set(key, { key, name: name.normalize("NFKC"), addr: addr.normalize("NFKC"), ward, owner: owner || prev?.owner || "", closed: /廃止/.test(tail) });
}
if (process.env.DRY) { const a=[...stores.values()]; console.log(a.length, a.filter(x=>x.owner).length); for (const x of a.filter((_,i)=>i%60==0)) console.log(JSON.stringify(x)); process.exit(0); }
(async () => {
  const geo = new Geocoder(join(W, "geocode-osaka.json"));
  const tiles = await TileLocator.open(join(W, "out", "japan-buildings.pmtiles"));
  const res: Record<string, any> = {};
  const st = { stores: 0, owner: 0, geo: 0, bld: 0, named: 0, pos: 0 };
  for (const s of stores.values()) {
    st.stores++;
    if (!s.owner || s.closed || !/株式会社|有限会社|合同会社|組合|法人|銀行|㈱|公社|大学|学校/.test(s.owner)) continue;
    st.owner++;
    const place = s.addr.replace(/\s*(外|他|ほか).*$/, "").replace(/、.*$/, "").replace(/[（(].*$/, "").replace(/番.*$/, "番");
    const c = await geo.locate("大阪府大阪市" + place);
    if (!c) continue;
    st.geo++;
    const near = (await tiles.near(c[0], c[1], 80)).filter((b) => b.d < 80);
    const nm = s.name.replace(/[（(]仮称[)）]/g, "");
    let hit = near.find((b) => b.name && nameSimilarity(nm, b.name) >= 0.6);
    const sure = !!hit;
    if (!hit) hit = near.find((b) => b.d === 0 && !b.name && (b.levels || b.height));
    if (!hit) continue;
    st.bld++; sure ? st.named++ : st.pos++;
    const e = (res[hit.cid] ??= { name: hit.name ?? nm, relations: [], unknown: [] });
    const base = `大阪市 大店立地法 届出一覧（2026-09-30時点）の設置者。店舗名: ${s.name}、所在地: ${s.addr}`;
    if (!e.relations.some((x: any) => x.company === s.owner)) e.relations.push({ role: "operator", company: s.owner, source_url: SRC, note: (sure ? "" : "未確認（位置だけで対応）。") + base });
  }
  geo.save();
  writeFileSync(join(ROOT, "data", "focus", "pending", "osaka-daiten.json"), JSON.stringify(res, null, 1) + "\n");
  console.log(st, "建物", Object.keys(res).length);
  await tiles.close();
})();
