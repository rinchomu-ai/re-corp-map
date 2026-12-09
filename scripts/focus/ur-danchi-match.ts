/**
 * UR賃貸住宅の団地の座標（ur-danchi-fetch.mjs の danchi.json）を全国の建物の形に当てる。
 *   出力：data/focus/pending/ur-danchi.json
 * 座標の近く（約100m）で、名前が団地名に近い建物は確認扱い。名前がない5階以上の棟は「未確認（位置だけで対応）」。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TileLocator, nameSimilarity } from "../lib/locate";
const ROOT = join(import.meta.dirname, "..", "..");
const W = join(ROOT, "..", "re-corp-map-work");
(async () => {
  const tiles = await TileLocator.open(join(W, "out", "japan-buildings.pmtiles"));
  const ds = (JSON.parse(readFileSync(join(W, "ur", "danchi.json"), "utf8")) as any[]).filter((d) => d.lat);
  const res: Record<string, any> = {};
  const st = { danchi: ds.length, withBld: 0, named: 0, pos: 0, noBld: 0 };
  for (const d of ds) {
    const near = (await tiles.near(d.lng, d.lat, 170)).filter((b) => b.d < 170);
    let any = false;
    for (const b of near) {
      const sim = b.name ? nameSimilarity(d.name, b.name) : 0;
      const tall = (b.levels ?? 0) >= 5 || (b.height ?? 0) >= 14;
      if (!(sim >= 0.6) && !(!b.name && tall && b.building !== "garage")) continue;
      if (b.name && sim < 0.6) continue;
      any = true;
      sim >= 0.6 ? st.named++ : st.pos++;
      const base = `UR賃貸住宅の団地「${d.name}」（${d.pref}）の座標付近。UR都市機構の賃貸住宅ページ`;
      const e = (res[b.cid] ??= { name: b.name ?? d.name + "（UR）", relations: [], unknown: [] });
      for (const role of ["owner", "operator"])
        if (!e.relations.some((x: any) => x.role === role))
          e.relations.push({ role, company: "UR都市機構", source_url: d.url, note: (sim >= 0.6 ? "" : "未確認（位置だけで対応）。") + base });
    }
    any ? st.withBld++ : st.noBld++;
  }
  writeFileSync(join(ROOT, "data", "focus", "pending", "ur-danchi.json"), JSON.stringify(res, null, 1));
  console.log(st, "建物", Object.keys(res).length);
  await tiles.close();
})();
