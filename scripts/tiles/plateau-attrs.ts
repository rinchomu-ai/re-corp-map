/**
 * PLATEAU の CityGML から、建物ごとの「名前・地上階数・地下階数・用途・建築年」を取り出し、地図の建物（OSM の cid）に結び付ける。
 *   npx tsx scripts/tiles/plateau-attrs.ts <japan-buildings.pmtiles> [--only=22100,13100] [--shard=0/3]
 *   → ../re-corp-map-work/plateau/attrs/<市区町村コード>.json
 *      { code, name, dataset, buildings: { "<cid>": { n?: 名前, a?: 地上階, b?: 地下階, u?: 用途コード, y?: 建築年 } } }
 *
 * 2026-12-06 ユーザー指示「トークン使わずに作業量を増やして」（5時間くらいの作業でよい）。
 * - 高さの取り込み（plateau-cities.ts）で終わった都市（done.d）の CityGML を、建物ファイルだけ Range で取り直す（plateau-zip-bldg.ts）
 * - 結び付け方：PLATEAU の建物の足もとの形の重心を含む地図の建物（点が形の中にあるときだけ。推測しない）
 * - 名前は地図の建物名がないところを埋める手がかりに、地下階は階数の表示に、用途・建築年は会社の手がかりに使う
 * - 途中で止まっても、終わった都市は飛ばして続きから
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "..", "..");
const CITIES = join(ROOT, "..", "re-corp-map-work", "plateau", "cities");
const OUT = join(ROOT, "..", "re-corp-map-work", "plateau", "attrs");
mkdirSync(OUT, { recursive: true });
const CKAN = "https://www.geospatial.jp/ckan/api/3/action";
const pm = process.argv[2];
const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const only = arg("only")?.split(",");
const [shardI, shardN] = (arg("shard") ?? "0/1").split("/").map(Number);
const tsx = (args: string[]) => execFileSync(process.execPath, [join(ROOT, "node_modules/tsx/dist/cli.mjs"), ...args], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 });

async function getJson<T>(url: string): Promise<T> {
  for (let t = 0; ; t++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${r.status}`);
      return (await r.json()) as T;
    } catch (e) {
      if (t >= 9) throw e;
      await new Promise((r) => setTimeout(r, 30_000));
    }
  }
}

// 都市の一覧：高さの取り込みで終わった都市（done.d/<コード>.json の dataset）
type Done = { name: string; dataset: string };
const cities: [string, Done][] = [];
for (const f of readdirSync(join(CITIES, "done.d"))) {
  const v = JSON.parse(readFileSync(join(CITIES, "done.d", f), "utf8"));
  if (v.dataset) cities.push([f.slice(0, -5), v]);
}
// 東京23区（高さは別の出典で入れたので done.d にない）
if (only?.includes("13100")) cities.push(["13100", { name: "東京都23区", dataset: "plateau-tokyo23ku-2023" }]);
const todo = cities
  .filter(([c]) => !only || only.includes(c))
  .filter((_, i) => i % shardN === shardI)
  .filter(([c]) => !existsSync(join(OUT, `${c}.json`)));
console.log(`都市 ${cities.length}・これから ${todo.length}`);

const tiles = await TileLocator.open(pm ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles"));
const POS = /<gml:posList[^>]*>([^<]+)<\/gml:posList>/;
const num = (re: RegExp, s: string) => {
  const m = re.exec(s);
  const v = m ? Number(m[1]) : NaN;
  return Number.isFinite(v) && v >= 0 && v < 9999 ? v : undefined;
};

for (const [code, d] of todo) {
  const t0 = Date.now();
  const bd = join(OUT, `${code}.bldg`);
  try {
    const p = (await getJson<{ result: { resources: { name: string; url: string }[] } }>(`${CKAN}/package_show?id=${d.dataset}`)).result;
    const res = p.resources.find((r) => /citygml/i.test(r.name) && /\.zip$/i.test(r.url));
    if (!res) throw new Error("CityGML の zip がない");
    tsx(["scripts/tiles/plateau-zip-bldg.ts", res.url, bd]);
    const out: Record<string, { n?: string; a?: number; b?: number; u?: string; y?: number }> = {};
    let all = 0, hit = 0, named = 0;
    for (const f of readdirSync(bd).filter((f) => f.endsWith(".gml.gz"))) {
      const xml = gunzipSync(readFileSync(join(bd, f))).toString("utf8");
      for (const m of xml.split(/<core:cityObjectMember>/).slice(1)) {
        const body = m.split(/<\/core:cityObjectMember>/)[0];
        if (!/<bldg:Building[\s>]/.test(body)) continue;
        all++;
        // 建物そのものの名前（部分 BuildingPart などの中の名前ではなく、最初の gml:name）
        const head = body.slice(0, body.search(/<bldg:(?:lod|consistsOfBuildingPart|boundedBy|outerBuildingInstallation)/) >>> 0 || 4000);
        const n = /<gml:name>([^<]{2,80})<\/gml:name>/.exec(head)?.[1]?.trim();
        const a = num(/<bldg:storeysAboveGround>(\d+)</, body);
        const b = num(/<bldg:storeysBelowGround>(\d+)</, body);
        const u = /<bldg:usage[^>]*>([^<]+)<\/bldg:usage>/.exec(body)?.[1];
        const y = num(/<bldg:yearOfConstruction>(\d{4})</, body);
        if (!n && !a && !b && !y) continue;
        // 足もとの形の重心
        const lod = /<bldg:lod0(?:RoofEdge|FootPrint)>([\s\S]*?)<\/bldg:lod0/.exec(body)?.[1] ?? /<bldg:lod1Solid>([\s\S]*?)<\/bldg:lod1Solid>/.exec(body)?.[1];
        const pos = lod ? POS.exec(lod)?.[1] : undefined;
        if (!pos) continue;
        const v = pos.trim().split(/\s+/).map(Number);
        let sx = 0, sy = 0, k = 0;
        for (let i = 0; i + 2 < v.length; i += 3) (sy += v[i]), (sx += v[i + 1]), k++;
        if (!k) continue;
        const tb = await tiles.at(sx / k, sy / k, 0);
        if (!tb?.exact || !tb.cid) continue;
        hit++;
        const cur = (out[tb.cid] ??= {});
        // 1つの地図の建物に PLATEAU の建物が複数あるときは、名前は最初のもの、階数は大きいほう
        if (n && !cur.n) (cur.n = n), named++;
        if (a !== undefined && a > 0) cur.a = Math.max(cur.a ?? 0, a);
        if (b !== undefined && b > 0) cur.b = Math.max(cur.b ?? 0, b);
        if (u && !cur.u) cur.u = u;
        if (y && y > 1850 && !cur.y) cur.y = y;
      }
    }
    writeFileSync(join(OUT, `${code}.json`), JSON.stringify({ code, name: d.name, dataset: d.dataset, source: res.url, license: "CC BY 4.0（国土交通省 Project PLATEAU）", at: new Date().toISOString(), all, hit, named, buildings: out }) + "\n");
    console.log(`${code} ${d.name}：建物 ${all}・地図の建物に当たった ${hit}・名前 ${named}（${((Date.now() - t0) / 60000).toFixed(1)}分）`);
    rmSync(bd, { recursive: true, force: true });
  } catch (e) {
    console.log(`× ${code} ${d.name}: ${String((e as Error).message ?? e).slice(0, 200)}`);
  }
}
await tiles.close();
