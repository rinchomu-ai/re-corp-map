/**
 * 全データの自動更新（定期実行用。AI は使わない）
 *   npm run update          … 毎週の更新（企業関係の候補・会社情報・公式サイト巡回 → 公開データ）
 *   npm run update -- --full … 上記に加え、日本全国の OSM を最新版にして全国タイル等を作り直す（毎月）
 *
 * - 各工程は独立に実行し、失敗しても次の工程へ進む（前段に依存する工程は飛ばす）
 * - 実行結果は data/ingest/update-runs.json に追記（開始・終了・各工程の成否・所要時間・エラー）
 * - --full は前回の全国更新から30日以上たっていれば自動で行う（--no-full で抑止）
 * - 確認済みの企業関係（data/curated）は変更しない。自動取得したものは常に「未検証」
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const WORK = process.env.WORK_DIR ?? join(ROOT, "../re-corp-map-work");
const OUT = join(WORK, "out");
const OSM_DIR = join(WORK, "osm");
const TILES = join(OUT, "japan-buildings.pmtiles");
const NAME_INDEX = join(OUT, "osm-name-index.json");
const PLANETILER = join(WORK, "tools/planetiler.jar");
const RUNS = join(ROOT, "data/ingest/update-runs.json");
const args = process.argv.slice(2);

type Step = { name: string; status: "ok" | "failed" | "skipped"; seconds: number; detail?: string };
const steps: Step[] = [];

function run(name: string, cmd: string, cmdArgs: string[], opts: { needs?: string[] } = {}): boolean {
  const failedDep = opts.needs?.find((n) => steps.find((s) => s.name === n)?.status !== "ok");
  if (failedDep) {
    steps.push({ name, status: "skipped", seconds: 0, detail: `前提の工程（${failedDep}）が失敗したため` });
    return false;
  }
  const t0 = Date.now();
  console.log(`\n=== ${name} ===`);
  const r = spawnSync(cmd, cmdArgs, { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32", env: { ...process.env, NATIONAL_TILES_FILE: TILES, NAME_INDEX_FILE: NAME_INDEX } });
  const ok = r.status === 0;
  steps.push({ name, status: ok ? "ok" : "failed", seconds: Math.round((Date.now() - t0) / 1000), detail: ok ? undefined : `exit ${r.status ?? r.error?.message}` });
  return ok;
}

async function download(url: string, dest: string) {
  const res = await fetch(url, { headers: { "User-Agent": process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1" } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const { Writable } = await import("node:stream");
  const { createWriteStream } = await import("node:fs");
  await res.body.pipeTo(Writable.toWeb(createWriteStream(dest)));
}

function md5(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("md5");
    createReadStream(file).on("data", (d) => h.update(d)).on("end", () => resolve(h.digest("hex"))).on("error", reject);
  });
}

/** Geofabrik の日本抽出を最新版に（MD5 照合）。失敗時は前回の PBF を残す */
async function refreshOsm(): Promise<string | null> {
  const t0 = Date.now();
  const name = "全国OSMデータのダウンロード";
  try {
    mkdirSync(OSM_DIR, { recursive: true });
    const tmp = join(OSM_DIR, "japan-latest.osm.pbf.part");
    const dest = join(OSM_DIR, "japan-latest.osm.pbf");
    const base = "https://download.geofabrik.de/asia/japan-latest.osm.pbf";
    await download(base, tmp);
    const expected = (await (await fetch(base + ".md5")).text()).split(/\s/)[0];
    const got = await md5(tmp);
    if (expected !== got) throw new Error(`MD5 不一致 ${got} != ${expected}`);
    renameSync(tmp, dest);
    steps.push({ name, status: "ok", seconds: Math.round((Date.now() - t0) / 1000), detail: `${(statSync(dest).size / 1e9).toFixed(2)}GB` });
    return dest;
  } catch (e) {
    steps.push({ name, status: "failed", seconds: Math.round((Date.now() - t0) / 1000), detail: String(e) });
    return null;
  }
}

function lastFullUpdate(): number {
  if (!existsSync(RUNS)) return 0;
  const runs = JSON.parse(readFileSync(RUNS, "utf8")) as { started_at: string; full: boolean; steps: Step[] }[];
  const ok = runs.filter((r) => r.full && r.steps.some((s) => s.name === "全国タイルの生成" && s.status === "ok"));
  return ok.length ? Date.parse(ok[ok.length - 1].started_at) : 0;
}

async function main() {
  const started = new Date().toISOString();
  const full = !args.includes("--no-full") && (args.includes("--full") || Date.now() - lastFullUpdate() > 30 * 86400_000);
  console.log(`更新開始 ${started}（${full ? "全国データも更新" : "毎週の更新"}）`);

  if (full) {
    const pbf = await refreshOsm();
    if (pbf && existsSync(PLANETILER)) {
      // 一時ファイルに作ってから置き換える（配信中のタイルを壊さない）
      const next = TILES.replace(/\.pmtiles$/, ".next.pmtiles");
      if (
        run("全国タイルの生成", "java", ["-Xmx4g", "-jar", PLANETILER, "generate-custom", "--schema=scripts/tiles/japan-buildings.yml", `--osm_path=${pbf}`, `--output=${next}`, `--tmpdir=${join(WORK, "tmp")}`, "--nodemap-storage=mmap", "--force"])
      ) {
        try {
          renameSync(next, TILES);
        } catch (e) {
          steps.push({ name: "全国タイルの置き換え", status: "failed", seconds: 0, detail: `${e}（開発サーバーが使用中の可能性。次回置き換え）` });
        }
      }
      run("建物名索引の作成", "npx", ["tsx", "scripts/tiles/name-index.ts", TILES, NAME_INDEX], { needs: ["全国タイルの生成"] });
      run("全国の建物数の集計", "npx", ["tsx", "scripts/tiles/stats.ts", TILES], { needs: ["全国タイルの生成"] });
      run("OSMの運営者・所有者タグ", "npx", ["tsx", "scripts/tiles/osm-operators.ts", TILES], { needs: ["全国タイルの生成"] });
    } else if (!existsSync(PLANETILER)) steps.push({ name: "全国タイルの生成", status: "skipped", seconds: 0, detail: "planetiler.jar がない" });
    run("初期エリアのOSM取得", "npx", ["tsx", "scripts/ingest/run.ts", "osm"]);
  }

  const haveTiles = existsSync(TILES);
  run("Wikidata（初期エリア）", "npx", ["tsx", "scripts/ingest/wikidata-relations.ts"]);
  if (haveTiles) run("Wikidata（全国）", "npx", ["tsx", "scripts/ingest/wikidata-japan.ts", TILES]);
  run("公開データ（中間）", "npx", ["tsx", "scripts/publish.ts"]);
  run("会社の売上高（Wikidata）", "npx", ["tsx", "scripts/ingest/wikidata-revenue.ts"]);
  run("会社の売上高（ウィキペディア）", "npx", ["tsx", "scripts/ingest/jawiki-revenue.ts"]);
  run("会社の業種", "npx", ["tsx", "scripts/ingest/wikidata-industry.ts"]);
  run("公式サイトの物件一覧", "npx", ["tsx", "scripts/ingest/crawl-portfolios.ts"]);
  run("大手J-REITの物件一覧", "npx", ["tsx", "scripts/ingest/reit-portfolios.ts"]);
  run("大手ゼネコンの施工実績", "npx", ["tsx", "scripts/ingest/gc-works.ts"]);
  run("大手デベロッパーの賃貸オフィス一覧", "npx", ["tsx", "scripts/ingest/developer-offices.ts"]);
  run("ウィキペディアの建物記事", "npx", ["tsx", "scripts/ingest/jawiki-buildings.ts"]);
  run("J-REIT・ゼネコンの記事の一覧", "npx", ["tsx", "scripts/ingest/jawiki-company-lists.ts"]);
  if (haveTiles) {
    run("建物名のブランドからの推定", "npx", ["tsx", "scripts/tiles/brand-buildings.ts", TILES]);
    run("ブランド推定の確認用一覧", "npx", ["tsx", "scripts/tiles/brand-review.ts"], { needs: ["建物名のブランドからの推定"] });
  }
  run("公開データ", "npx", ["tsx", "scripts/publish.ts"]);
  // 自分の端末向けに配信している本番版（dist/）にも新しいデータを反映する
  run("本番ビルド", "npm", ["run", "build"]);

  const runs = existsSync(RUNS) ? JSON.parse(readFileSync(RUNS, "utf8")) : [];
  runs.push({ started_at: started, finished_at: new Date().toISOString(), full, steps });
  writeFileSync(RUNS, JSON.stringify(runs.slice(-100), null, 2) + "\n");
  console.log("\n" + steps.map((s) => `${s.status === "ok" ? "OK " : s.status === "failed" ? "NG " : "-- "}${s.name}（${s.seconds}秒）${s.detail ? " " + s.detail : ""}`).join("\n"));
  process.exitCode = steps.some((s) => s.status === "failed") ? 1 : 0;
}

main();
