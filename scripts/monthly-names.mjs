/**
 * 月1回の地図と建物名の更新（ops/sources.json の "names" から呼ばれる。手でも動かせる）
 *   node scripts/monthly-names.mjs <出力.json>
 *
 * 1. 全国の OSM（Geofabrik の japan-latest.osm.pbf、約2.6GB）を取り直す（途中で切れても続きから。MD5 を確かめる）
 * 2. 建物の形（japan-buildings.pmtiles）を別ファイルに作り、できたら差し替える（前の版は japan-buildings-prev.pmtiles に残す）
 * 3. 全国の建物名の索引・建物数の集計を作り直す
 * 4. 国土地理院の注記を取り直して、名前のない建物の呼び名を作る（scripts/ingest/gsi-anno.ts。25日より古い区画だけ取り直す）
 * 5. 資料の物件名と合わせる（scripts/ingest/extra-names.ts）
 * 6. rclone に R2（名前 r2）が登録されていれば、建物の形を R2 に上げ直す（公開中の地図の建物の形が新しくなる）
 * 7. 点検に回すため、空の調査結果（関係なし）を <出力.json> に書く。反映（approve）で公開データ作り直し・コミット・プッシュまで進む
 */
import { spawnSync } from "node:child_process";
import { existsSync, renameSync, rmSync, statSync, writeFileSync, readFileSync, createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const out = process.argv[2];
if (!out) throw new Error("使い方: node scripts/monthly-names.mjs <出力.json>");
const ROOT = join(import.meta.dirname, "..");
const WORK = join(ROOT, "../re-corp-map-work");
const OSM = join(WORK, "osm");
const TILES = join(WORK, "out/japan-buildings.pmtiles");
const log = (s) => console.log(`${new Date().toISOString()} ${s}`);
const run = (cmd, args, opts = {}) => {
  log(`$ ${cmd} ${args.join(" ")}`);
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32", ...opts });
  if (r.status !== 0) throw new Error(`失敗：${cmd} ${args.join(" ")}（${r.status}）`);
};
const md5 = (f) => new Promise((res, rej) => { const h = createHash("md5"); createReadStream(f).on("data", (d) => h.update(d)).on("end", () => res(h.digest("hex"))).on("error", rej); });

// 1. OSM
const url = "https://download.geofabrik.de/asia/japan-latest.osm.pbf";
const part = join(OSM, "japan-latest.osm.pbf.part");
const pbf = join(OSM, "japan-latest.osm.pbf");
for (let i = 1; ; i++) {
  const r = spawnSync("curl", ["-sSL", "-C", "-", "--retry", "5", "--retry-delay", "30", "-o", part, url], { stdio: "inherit" });
  if (r.status === 0) break;
  if (i >= 8) throw new Error("OSM のダウンロードが8回切れた");
  log(`ダウンロードが切れた（${i}回目）。1分後に続きから`);
  spawnSync(process.platform === "win32" ? "timeout" : "sleep", process.platform === "win32" ? ["/t", "60", "/nobreak"] : ["60"], { stdio: "ignore", shell: true });
}
const expected = (await (await fetch(url + ".md5")).text()).split(/\s/)[0];
if ((await md5(part)) !== expected) {
  rmSync(part, { force: true });
  throw new Error("MD5 が合わない（壊れたファイルは消した。次回は最初から）");
}
renameSync(part, pbf);
log(`OSM ${(statSync(pbf).size / 1e9).toFixed(2)}GB`);

// 2. 建物の形
const next = TILES.replace(/\.pmtiles$/, ".next.pmtiles");
run("java", ["-Xmx4g", "-jar", join(WORK, "tools/planetiler.jar"), "generate-custom", "--schema=scripts/tiles/japan-buildings.yml", `--osm_path=${pbf}`, `--output=${next}`, `--tmpdir=${join(WORK, "tmp")}`, "--nodemap-storage=mmap", "--force"]);
const prev = TILES.replace(/\.pmtiles$/, "-prev.pmtiles");
rmSync(prev, { force: true });
if (existsSync(TILES)) renameSync(TILES, prev);
renameSync(next, TILES);

// 3. 建物名の索引・集計
run("npx", ["tsx", "scripts/tiles/name-index.ts", TILES, join(WORK, "out/osm-name-index.json")]);
run("npx", ["tsx", "scripts/tiles/stats.ts", TILES]);

// 4〜5. 国土地理院の注記・物件名
rmSync(join(WORK, "gsi-anno/tiles.json"), { force: true }); // 区画の一覧は新しい建物の形で作り直す
run("npx", ["tsx", "scripts/ingest/gsi-anno.ts"], { env: { ...process.env, GSI_CACHE_MAX_AGE_DAYS: "25" } });
run("npx", ["tsx", "scripts/ingest/extra-names.ts"]);

// 6. R2
const remotes = spawnSync("rclone", ["listremotes"], { encoding: "utf8", shell: process.platform === "win32" }).stdout ?? "";
if (/^r2:/m.test(remotes)) run("rclone", ["copy", TILES, "r2:fudousan-map", "--s3-chunk-size", "64M"]);
else log("rclone に R2（r2）が登録されていないので、R2 への上げ直しは飛ばした（docs/公開手順.md の 2-4）");

// 7. 点検に回す空の結果
writeFileSync(out, "{}\n");
const stats = JSON.parse(readFileSync(join(ROOT, "data/reports/national-tiles-stats.json"), "utf8")).total;
log(`終わり：建物 ${stats.buildings}・名前あり ${stats.named}・タップできる ${stats.tappable}`);
