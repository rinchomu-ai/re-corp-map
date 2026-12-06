/**
 * PLATEAU の実測の高さを、都市ごとに順番に入れていく（2026-12-03 ユーザー指示「残りの大都市、将来的には全国。順次進めて」）
 *   npx tsx scripts/tiles/plateau-cities.ts <japan-buildings.pmtiles> [--limit=5] [--only=14100,23100] [--skip=22130] [--shard=0/3]
 *   --shard=i/n：残りの都市を n 本に分けたうちの i 本目だけ（裏で n 本同時に流すとき。2026-12-06 ユーザー指示「裏でもっと複数、いろんな地域で」）
 *
 * 1都市ごとに：
 *   1. G空間情報センター（CKAN）の都市のデータセット（plateau-<市区町村コード>-<名前>-<年度>）のうち、いちばん新しい年度の CityGML の zip を探す
 *   2. ダウンロード → scripts/tiles/plateau-citygml.ts で建物ごとの高さと形にする → plateau-heights.ts --area=city で地図の建物に割り当てる
 *   3. 終わった都市は ../re-corp-map-work/plateau/cities/done.json に記録し、zip と中間ファイルは消す（容量のため）
 * 順番：政令市 → 県庁所在地・中核市など（コード順）。東京23区（t23-）と大阪市（osk-）はもう入っているので飛ばす
 * 新しい年度のデータが一部の地区だけのことがあるので、建物が少なすぎる（1,000棟未満）ときは1つ前の年度も試す
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const WORK = join(ROOT, "..", "re-corp-map-work", "plateau", "cities");
mkdirSync(WORK, { recursive: true });
const CKAN = "https://www.geospatial.jp/ckan/api/3/action";
const pm = process.argv[2];
if (!pm) {
  console.error("使い方: npx tsx scripts/tiles/plateau-cities.ts <japan-buildings.pmtiles> [--limit=5] [--only=14100,23100]");
  process.exit(1);
}
const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const limit = Number(arg("limit") ?? 999);
const only = arg("only")?.split(",");
const skip = arg("skip")?.split(",") ?? [];
const [shardI, shardN] = (arg("shard") ?? "0/1").split("/").map(Number);

/** 政令市（大阪市・東京23区はもう入っている） */
const DESIGNATED = ["14100", "23100", "01100", "40130", "26100", "28100", "14130", "11100", "34100", "04100", "40100", "12100", "27140", "15100", "22130", "14150", "22100", "33100", "43100"];
const SKIP = (code: string) => /^131\d\d$/.test(code) || code === "13100" || code === "27100";

async function getJson<T>(url: string): Promise<T> {
  for (let t = 0; ; t++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${r.status}`);
      return (await r.json()) as T;
    } catch (e) {
      // ネットが数分切れても都市を失敗にしないよう、30秒おきに10回まで
      if (t >= 9) throw e;
      await new Promise((r) => setTimeout(r, 30_000));
    }
  }
}

type Done = Record<string, { name: string; dataset: string; buildings: number; heights: number; extra: number; cells: number; minutes: number; at: string } | { error: string; at: string }>;
const doneFile = join(WORK, "done.json");
const done: Done = existsSync(doneFile) ? JSON.parse(readFileSync(doneFile, "utf8")) : {};
// 何本も同時に流すと done.json の読み直し・書き込みがぶつかって記録が消えた（2026-12-06：164都市終わったのに56都市分しか残っていなかった）。
// 都市ごとのファイル done.d/<コード>.json にも書き、読むときに合わせる
const doneDir = join(WORK, "done.d");
mkdirSync(doneDir, { recursive: true });
for (const f of readdirSync(doneDir)) {
  if (!f.endsWith(".json")) continue;
  const c = f.slice(0, -5);
  const v = JSON.parse(readFileSync(join(doneDir, f), "utf8")) as Done[string];
  if (!done[c] || ("error" in done[c] && !("error" in v))) done[c] = v;
}
// 同時に流すほかの本の結果を消さないよう、書く直前に読み直して自分の都市だけ入れる
const save = (code: string) => {
  const now: Done = existsSync(doneFile) ? JSON.parse(readFileSync(doneFile, "utf8")) : {};
  writeFileSync(join(doneDir, `${code}.json`), JSON.stringify(done[code]) + "\n");
  for (const f of readdirSync(doneDir)) if (f.endsWith(".json")) now[f.slice(0, -5)] = JSON.parse(readFileSync(join(doneDir, f), "utf8"));
  now[code] = done[code];
  writeFileSync(doneFile, JSON.stringify(now, null, 1) + "\n");
};

// 都市ごとの年度の一覧
const names = (await getJson<{ result: string[] }>(`${CKAN}/package_list`)).result;
const byCode = new Map<string, { name: string; year: number }[]>();
for (const n of names) {
  const m = /^plateau-(\d{5})-(.+)-(\d{4})$/.exec(n);
  if (!m) continue;
  (byCode.get(m[1]) ?? byCode.set(m[1], []).get(m[1])!).push({ name: n, year: Number(m[3]) });
}
for (const v of byCode.values()) v.sort((a, b) => b.year - a.year);
const order = [...DESIGNATED.filter((c) => byCode.has(c)), ...[...byCode.keys()].filter((c) => !DESIGNATED.includes(c)).sort()]
  .filter((c) => !SKIP(c) && !(c in done && !("error" in done[c])))
  .filter((c) => !only || only.includes(c))
  .filter((c) => !skip.includes(c))
  .filter((_, i) => i % shardN === shardI);
console.log(`PLATEAU の都市 ${byCode.size}・これから ${Math.min(order.length, limit)} 都市`);

const tsx = (args: string[]) => execFileSync(process.execPath, [join(ROOT, "node_modules/tsx/dist/cli.mjs"), ...args], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 });

let n = 0;
for (const code of order) {
  if (n >= limit) break;
  n++;
  const t0 = Date.now();
  const zip = join(WORK, `${code}.zip`), bd = join(WORK, `${code}.bldg`), nd = join(WORK, `${code}.ndjson`);
  let keepZip = false;
  try {
    let got: { dataset: string; title: string; year: number; buildings: number } | null = null;
    for (const ds of byCode.get(code)!.slice(0, 3)) {
      const p = (await getJson<{ result: { title: string; resources: { name: string; format: string; url: string }[] } }>(`${CKAN}/package_show?id=${ds.name}`)).result;
      // CityGML の zip（版が複数あれば先頭＝新しい版）
      const res = p.resources.find((r) => /citygml/i.test(r.name) && /\.zip$/i.test(r.url));
      if (!res) continue;
      console.log(`${code} ${p.title}：${res.url}`);
      // 静岡県の都市などは zip が 8GB 以上あり、90分で切れて最初からやり直しになっていた（2026-12-06）。
      // 途中から続けて（-C -）、切れたら続きを取る。熱海市は 15GB あり、90分の時間切れ8回でも足りなかった（2026-12-06）ので、
      // 時間では切らず、5分間ほぼ止まったときだけ切って続きを取る（最大30回）
      // さらに 2026-12-06：静岡市 114GB・浜松市 269GB と丸ごとでは丸1日以上・ディスクにも入らないとわかり、
      // zip の目録を読んで建物ファイル（udx/bldg/*.gml）だけを Range で取るやり方に変えた（静岡市は建物 833 個・1分足らず）。
      // 切れたら取れたファイルは残し（keepZip）、次に流したとき続きから取る
      try {
        tsx(["scripts/tiles/plateau-zip-bldg.ts", res.url, bd]);
      } catch (e) {
        keepZip = true;
        throw e;
      }
      const out = tsx(["scripts/tiles/plateau-citygml.ts", bd, nd]);
      rmSync(bd, { recursive: true, force: true });
      // 最後の結果は console.log のオブジェクト（「{ '建物': 123, ... }」のように、名前が ' で囲まれる）
      const b = Number(/'?建物'?: (\d+)/.exec(out.slice(out.lastIndexOf("{")))?.[1] ?? 0);
      rmSync(zip, { force: true });
      if (b >= 1000) {
        got = { dataset: ds.name, title: p.title, year: ds.year, buildings: b };
        break;
      }
      console.log(`  建物 ${b} 棟（少ないので前の年度を試す）`);
    }
    if (!got) throw new Error("CityGML の建物が見つからない");
    const name = got.title.replace(/^3D都市モデル（Project PLATEAU）/, "").replace(/（\d{4}年度）$/, "").trim() || code;
    const out = tsx(["scripts/tiles/plateau-heights.ts", pm, "--area=city", `--code=${code}`, `--name=${name}`, `--year=${got.year}`, `--ndjson=${nd}`]);
    const last = out.slice(out.lastIndexOf("{")); // 結果のオブジェクト（複数行になることがある）
    const num = (k: string) => Number(new RegExp(`'?${k}'?: (\\d+)`).exec(last)?.[1] ?? 0);
    done[code] = { name, dataset: got.dataset, buildings: got.buildings, heights: num("高さを割り当てた建物"), extra: num("地図にない建物"), cells: num("マス"), minutes: Math.round((Date.now() - t0) / 6000) / 10, at: new Date().toISOString() };
    console.log(`  → ${JSON.stringify(done[code])}`);
  } catch (e) {
    done[code] = { error: String((e as Error).message ?? e).slice(0, 300), at: new Date().toISOString() };
    console.log(`  × ${code}: ${done[code] && "error" in done[code] ? done[code].error : ""}`);
  } finally {
    if (!keepZip) rmSync(bd, { recursive: true, force: true });
    rmSync(zip, { force: true });
    rmSync(nd, { force: true });
    save(code);
  }
}
