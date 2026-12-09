/** bb-region の外れ診断：npx tsx scripts/focus/bb-diagnose.ts [地域slug...]  → 地域別の当たり率と外れ原因の件数、../re-corp-map-work/bb-diag.json に外れ詳細 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { TileLocator, nameSimilarity } from "../lib/locate";
const ROOT = join(import.meta.dirname, "..", "..");
const W = join(ROOT, "..", "re-corp-map-work");
const regs = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync(join(W, "bb-regions")).map((f) => f.replace(/\.json$/, ""));
(async () => {
  const tiles = await TileLocator.open(join(W, "out", "japan-buildings.pmtiles"));
  const out: any[] = [], rows: any[] = [];
  for (const g of regs) {
    const recs = Object.values(JSON.parse(readFileSync(join(W, "bb-regions", g + ".json"), "utf8"))) as any[];
    const c: Record<string, number> = { coords: 0, hit150: 0, hit_wide: 0, in_named: 0, in_unnamed_floor: 0, no_bld: 0, near_only: 0, no_rel: 0 };
    for (const r of recs) {
      if (r.lat == null) continue;
      c.coords++;
      const near = await tiles.near(r.lng, r.lat, 400);
      const titles = [r.title, ...r.title.split(/[（）()]/)].filter((x: string) => x.length >= 3);
      const sims = near.map((b: any) => ({ b, sim: Math.max(0, ...titles.map((t: string) => nameSimilarity(t, b.name))) }));
      const fl = Number(r.floors?.match(/(\d+)階/)?.[1]);
      let cls = "";
      if (sims.some((x) => x.sim >= 0.6 && x.b.d < 150)) cls = "hit150";
      else if (sims.some((x) => x.sim >= 0.6)) cls = "hit_wide";
      else if (near.some((b: any) => b.d === 0 && !b.name && fl && b.levels && Math.abs(b.levels - fl) <= 1)) cls = "hit150";
      else if (near.some((b: any) => b.d === 0 && b.name)) cls = "in_named";
      else if (near.some((b: any) => b.d === 0)) cls = "in_unnamed_floor";
      else if (!near.some((b: any) => b.d < 150)) cls = "no_bld";
      else cls = "near_only";
      c[cls]++;
      if (cls !== "hit150") out.push({ g, cls, title: r.title, addr: r.addr, floors: r.floors, lat: r.lat, lng: r.lng, near: near.slice(0, 4).map((b: any) => `${b.name ?? "-"}|${b.levels ?? ""}|${Math.round(b.d)}`) });
    }
    rows.push({ g, rec: recs.length, ...c, rate: c.coords ? Math.round((100 * c.hit150) / c.coords) : 0 });
  }
  rows.sort((a, b) => a.rate - b.rate);
  console.table(rows);
  writeFileSync(join(W, "bb-diag.json"), JSON.stringify(out));
  await tiles.close();
})();
