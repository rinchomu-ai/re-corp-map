/**
 * PLATEAU 東京23区（CityGML 2022年度）から、名前（gml:name）が付いている建物を取り出す（2026-12-03 ユーザー指示「高さ30m以上の東京の建物の名前と建物情報が欠けている。まずスクリプトで」）
 *   npx tsx scripts/tall/plateau-names.ts
 * - zip は 5.8GB あるので全部は落とさず、HTTP の Range で建物のファイル（udx/bldg、約0.9GB）だけ読む（scripts/lib/remoteZip.ts）
 * - 東京の 2022年度データには用途・階数・建築年は入っていない（2026-12-03 に確認）。名前・実測の高さ・住所だけ
 * 出力: ../re-corp-map-work/tall/plateau-names.ndjson  1行1棟 {"id","name","h","addr","rings"}。途中から続けられる（済んだファイルは done に記録）
 * 出典: 3D都市モデル（Project PLATEAU）東京都23区（2022年度）、国土交通省、CC BY 4.0
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { listZip, readEntry } from "../lib/remoteZip";

const ROOT = join(import.meta.dirname, "..", "..");
const WORK = join(ROOT, "..", "re-corp-map-work", "tall");
mkdirSync(WORK, { recursive: true });
export const PLATEAU_T23_2022 = "https://assets.cms.plateau.reearth.io/assets/74/b317b5-a7b0-426f-ba8b-af5f777c76c5/13100_tokyo23-ku_2022_citygml_1_2_op.zip";
const OUT = join(WORK, "plateau-names.ndjson");
const DONE = join(WORK, "plateau-names.done.json");
const done = new Set<string>(existsSync(DONE) ? JSON.parse(readFileSync(DONE, "utf8")) : []);

const r7 = (v: number) => Math.round(v * 1e7) / 1e7;
const POS = /<gml:posList[^>]*>([^<]+)<\/gml:posList>/;
function ring(body: string): [number, number][] | null {
  const lod0 = /<bldg:lod0(?:RoofEdge|FootPrint)>([\s\S]*?)<\/bldg:lod0(?:RoofEdge|FootPrint)>/.exec(body);
  const m = lod0 && POS.exec(lod0[1]);
  if (!m) return null;
  const v = m[1].trim().split(/\s+/).map(Number);
  const out: [number, number][] = [];
  for (let i = 0; i + 2 < v.length; i += 3) out.push([r7(v[i + 1]), r7(v[i])]);
  return out.length >= 4 ? out : null;
}

const { entries } = await listZip(PLATEAU_T23_2022);
const files = entries.filter((e) => /udx\/bldg\/[^/]+\.gml$/.test(e.name) && !done.has(e.name));
console.log(`建物のファイル 残り ${files.length}`);
let n = 0;
const t0 = Date.now();
for (const [i, e] of files.entries()) {
  const xml = (await readEntry(PLATEAU_T23_2022, e)).toString("utf8");
  const lines: string[] = [];
  for (const part of xml.split("<core:cityObjectMember>").slice(1)) {
    const body = part.split("</core:cityObjectMember>")[0];
    // 建物自身の名前（部分 BuildingPart の名前ではなく、最初の gml:name）
    const name = /<bldg:Building gml:id="[^"]*">\s*<gml:name>([^<]+)<\/gml:name>/.exec(body)?.[1]?.trim();
    if (!name) continue;
    const rg = ring(body);
    if (!rg) continue;
    const h = Number(/<bldg:measuredHeight[^>]*>([\d.]+)</.exec(body)?.[1] ?? NaN);
    const id = /<uro:buildingID>([^<]+)</.exec(body)?.[1] ?? "";
    const addr = /<xAL:LocalityName[^>]*>([^<]+)</.exec(body)?.[1] ?? "";
    lines.push(JSON.stringify({ id, name, h: Number.isFinite(h) ? h : null, addr, rings: [rg] }));
  }
  if (lines.length) appendFileSync(OUT, lines.join("\n") + "\n");
  n += lines.length;
  done.add(e.name);
  if ((i + 1) % 10 === 0 || i === files.length - 1) {
    writeFileSync(DONE, JSON.stringify([...done]));
    console.log(`${i + 1}/${files.length} ファイル・名前つき ${n} 棟（${Math.round((Date.now() - t0) / 1000)}秒）`);
  }
}
writeFileSync(DONE, JSON.stringify([...done]));
console.log({ 名前つきの建物: n });
