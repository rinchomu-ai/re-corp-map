/**
 * PLATEAU の CityGML（G空間情報センターで都市ごとに配っている zip）から、建物ごとの「実測の高さ」と「足もとの形」を取り出す
 *   npx tsx scripts/tiles/plateau-citygml.ts <CityGML の zip> <出力.ndjson>
 * 2026-12-03 ユーザー指示「大阪で（23区以外の PLATEAU を1都市試す）」
 *
 * - 読むもの: zip の中の udx/bldg/*.gml（建物モデル）。zip は展開せず、ファイルごとに unzip -p で読む
 * - 高さ: bldg:measuredHeight（航空測量による実測）。ないもの・0以下は使わない
 * - 形: lod0（lod0RoofEdge / lod0FootPrint）の外周。なければ lod1Solid の面のうち、いちばん低い水平な面
 *   座標は 緯度 経度 高さ の順（EPSG:6697）なので、経度・緯度の順に直す
 * - 建物ID: uro:buildingID（例 27100-bldg-12345）。なければ gml:id
 * 出力: 1行1棟 {"id","h","rings":[[[経度,緯度],...]]}（scripts/tiles/plateau-heights.ts --area=<都市> が読む）
 */
import { execFileSync } from "node:child_process";
import { createWriteStream, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [zip, out] = process.argv.slice(2);
if (!zip || !out) {
  console.error("使い方: npx tsx scripts/tiles/plateau-citygml.ts <CityGML の zip> <出力.ndjson>");
  process.exit(1);
}

// zip の代わりに、scripts/tiles/plateau-zip-bldg.ts で建物ファイルだけ取ったフォルダ（*.gml.gz）も読める（2026-12-06）
const isDir = statSync(zip).isDirectory();
const files = isDir
  ? readdirSync(zip).filter((f) => f.endsWith(".gml.gz")).sort()
  : execFileSync("unzip", ["-Z1", zip], { maxBuffer: 1 << 28 })
      .toString("utf8")
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => /(^|\/)udx\/bldg\/[^/]+\.gml$/.test(s));
console.log(`建物のファイル ${files.length} 個`);

type Ring = [number, number][];
const r7 = (v: number) => Math.round(v * 1e7) / 1e7;
/** posList（緯度 経度 高さ の並び）を [経度, 緯度] の輪と、高さの平均に */
function parsePos(s: string): { ring: Ring; z: number; flat: boolean } {
  const v = s.trim().split(/\s+/).map(Number);
  const ring: Ring = [];
  let zs = 0, zmin = Infinity, zmax = -Infinity;
  for (let i = 0; i + 2 < v.length; i += 3) {
    ring.push([r7(v[i + 1]), r7(v[i])]);
    zs += v[i + 2];
    zmin = Math.min(zmin, v[i + 2]);
    zmax = Math.max(zmax, v[i + 2]);
  }
  return { ring, z: zs / Math.max(1, ring.length), flat: zmax - zmin < 0.5 };
}
const POS = /<gml:posList[^>]*>([^<]+)<\/gml:posList>/g;

function footprint(xml: string): Ring | null {
  const lod0 = /<bldg:lod0(?:RoofEdge|FootPrint)>([\s\S]*?)<\/bldg:lod0(?:RoofEdge|FootPrint)>/.exec(xml);
  if (lod0) {
    const m = POS.exec(lod0[1]);
    POS.lastIndex = 0;
    if (m) return parsePos(m[1]).ring;
  }
  const lod1 = /<bldg:lod1Solid>([\s\S]*?)<\/bldg:lod1Solid>/.exec(xml);
  if (!lod1) return null;
  let best: { ring: Ring; z: number } | null = null;
  for (const m of lod1[1].matchAll(POS)) {
    const p = parsePos(m[1]);
    if (p.flat && p.ring.length >= 4 && (!best || p.z < best.z)) best = p;
  }
  return best?.ring ?? null;
}

const ws = createWriteStream(out);
let n = 0, noH = 0, noShape = 0;
const t0 = Date.now();
for (const [fi, f] of files.entries()) {
  const xml = (isDir ? gunzipSync(readFileSync(join(zip, f))) : execFileSync("unzip", ["-p", zip, f], { maxBuffer: 1 << 30 })).toString("utf8");
  // 1棟ずつ（cityObjectMember の中身）
  for (const m of xml.split(/<core:cityObjectMember>/).slice(1)) {
    const body = m.split(/<\/core:cityObjectMember>/)[0];
    if (!/<bldg:Building[\s>]/.test(body)) continue;
    const hm = /<bldg:measuredHeight[^>]*>([\d.]+)<\/bldg:measuredHeight>/.exec(body);
    const h = hm ? Number(hm[1]) : NaN;
    if (!(h > 0)) {
      noH++;
      continue;
    }
    const ring = footprint(body);
    if (!ring || ring.length < 4) {
      noShape++;
      continue;
    }
    const id = /<uro:buildingID>([^<]+)<\/uro:buildingID>/.exec(body)?.[1] ?? /<bldg:Building gml:id="([^"]+)"/.exec(body)?.[1] ?? "";
    ws.write(JSON.stringify({ id, h: Math.round(h * 10) / 10, rings: [ring] }) + "\n");
    n++;
  }
  if ((fi + 1) % 20 === 0 || fi === files.length - 1) console.log(`${fi + 1}/${files.length} ファイル・${n} 棟（${Math.round((Date.now() - t0) / 1000)}秒）`);
}
ws.end();
console.log({ 建物: n, 高さなし: noH, 形なし: noShape, 秒: Math.round((Date.now() - t0) / 1000) });
