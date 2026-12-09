/** 実態測定：辺を共有する組のうち、片方だけ会社情報（hints）がある組を数える。使い方：npx tsx scripts/groups/measure.ts [丸の内|新宿|渋谷|梅田] */
import { readFileSync, writeFileSync } from "node:fs";
import { loadPolys, metersPerUnit, openPm, tileOf, touchingPairs, nameSimilarity } from "./lib";

const AREAS: Record<string, [number, number, number, number]> = {
  丸の内: [139.755, 35.672, 139.775, 35.69],
  新宿: [139.688, 35.683, 139.708, 35.700],
  渋谷: [139.693, 35.652, 139.713, 35.67],
  梅田: [135.488, 34.695, 135.508, 34.712],
};
const hintIdx = JSON.parse(readFileSync("public/data/hints/index.json", "utf8")).buildings as Record<string, unknown>;
const { pm, close } = await openPm("../re-corp-map-work/out/japan-buildings.pmtiles");
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(AREAS);
const all: unknown[] = [];
for (const nm of names) {
  const [w, s, e, n] = AREAS[nm];
  const [x0, y1] = tileOf(w, s), [x1, y0] = tileOf(e, n);
  const polys = await loadPolys(pm, x0, y0, x1, y1);
  const pairs = touchingPairs(polys);
  const mpu = metersPerUnit((s + n) / 2);
  const one = pairs.filter((p) => !!hintIdx[p.a.cid] !== !!hintIdx[p.b.cid]);
  const rows = one.map((p) => {
    const [inf, no] = hintIdx[p.a.cid] ? [p.a, p.b] : [p.b, p.a];
    return { area: nm, informed: inf.cid, informedName: inf.name, other: no.cid, otherName: no.name, otherBuilding: no.building, sharedM: +(p.shared * mpu).toFixed(1), sim: nameSimilarity(inf.name, no.name), hA: inf.height ?? (inf.levels ? inf.levels * 3.5 : null), hB: no.height ?? (no.levels ? no.levels * 3.5 : null), otherAreaM2: Math.round(no.area * mpu * mpu), informedAreaM2: Math.round(inf.area * mpu * mpu), lng: no.lng, lat: no.lat };
  });
  const sameName = rows.filter((r) => r.sim >= 1), unnamed = rows.filter((r) => !r.otherName);
  console.log(nm, { polys: polys.length, touching: pairs.length, oneSided: rows.length, sameName: sameName.length, otherUnnamed: unnamed.length });
  all.push(...rows);
}
writeFileSync("../re-corp-map-work/tmp/group-measure.json", JSON.stringify(all, null, 1));
await close();
