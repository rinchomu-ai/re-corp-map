/**
 * 住宅供給公社の団地一覧（住所つき）を住所→座標→建物に当てる
 *   npx tsx scripts/focus/kosha-match.ts <入力.json> <会社名> <出力名>
 *   入力: [{name,addr,url,pref?}]   出力: data/focus/pending/<出力名>.json
 * 名前が近い建物は確認扱い、名前のない5階以上の棟は「未確認（位置だけで対応）」。developer/owner/operator を付ける。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Geocoder, TileLocator, nameSimilarity } from "../lib/locate";
const ROOT = join(import.meta.dirname, "..", "..");
const W = join(ROOT, "..", "re-corp-map-work");
const [inp, company, outName] = process.argv.slice(2);
(async () => {
  const geo = new Geocoder(join(W, "kosha", "geocode.json"));
  const tiles = await TileLocator.open(join(W, "out", "japan-buildings.pmtiles"));
  const ds = JSON.parse(readFileSync(inp, "utf8")) as any[];
  const res: Record<string, any> = {};
  const st = { danchi: ds.length, geo: 0, withBld: 0 };
  for (const d of ds) {
    const pt = await geo.locate((d.pref ?? "") + d.addr);
    if (!pt) continue;
    st.geo++;
    const near = (await tiles.near(pt[0], pt[1], 150)).filter((b) => b.d < 150);
    let any = false;
    for (const b of near) {
      const sim = b.name ? nameSimilarity(d.name, b.name) : 0;
      const tall = (b.levels ?? 0) >= 5 || (b.height ?? 0) >= 14;
      if (b.name ? sim < 0.6 : !(tall && b.building !== "garage")) continue;
      any = true;
      const e = (res[b.cid] ??= { name: b.name ?? d.name + "（公社）", relations: [], unknown: [] });
      for (const role of ["developer", "owner", "operator"])
        if (!e.relations.some((x: any) => x.role === role))
          e.relations.push({ role, company, source_url: d.url, note: (sim >= 0.6 ? "" : "未確認（住所の位置だけで対応）。") + `${company}の賃貸住宅「${d.name}」（${d.addr}）。公社の団地一覧` });
    }
    if (any) st.withBld++;
  }
  geo.save();
  writeFileSync(join(ROOT, "data", "focus", "pending", outName + ".json"), JSON.stringify(res, null, 1));
  console.log(st, "建物", Object.keys(res).length);
  await tiles.close();
})();
