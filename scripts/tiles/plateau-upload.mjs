/**
 * 軽くした PLATEAU の建物3Dモデル（scripts/tiles/plateau-optimize.py の出力）を Cloudflare R2 に置く
 *   node scripts/tiles/plateau-upload.mjs [--area=shinagawa]
 *
 * 置き場所: R2 バケット fudousan-map の plateau/<area>-2025-lod2/（tileset.json と data/*.b3dm）
 * 公開URL: https://pub-af73fea4f1b74bcc9ffbff490c58cd09.r2.dev/plateau/<area>-2025-lod2/tileset.json
 * 同じ大きさのファイルが既にあれば置き直さない（--force で全部置き直す）
 */
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { spawn } from "node:child_process";

const ROOT = join(import.meta.dirname, "..", "..");
const area = process.argv.find((a) => a.startsWith("--area="))?.slice(7) ?? "shinagawa";
const force = process.argv.includes("--force");
const BUCKET = "fudousan-map";
const PUBLIC = "https://pub-af73fea4f1b74bcc9ffbff490c58cd09.r2.dev";
const prefix = `plateau/${area}-2025-lod2`;
const dir = join(ROOT, "..", "re-corp-map-work", "plateau", area, "opt");

const files = [];
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
};
walk(dir);
// tileset.json は最後に置く（途中で見た人が、まだない区画を読みに行かないように）
files.sort((a, b) => (a.endsWith("tileset.json") ? 1 : 0) - (b.endsWith("tileset.json") ? 1 : 0));

const run = (args) =>
  new Promise((res) => {
    const p = spawn("npx", ["wrangler", ...args], { cwd: ROOT, shell: true });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => res({ code, out }));
  });

async function remoteSize(key) {
  if (force) return -1;
  try {
    const r = await fetch(`${PUBLIC}/${key}`, { method: "HEAD" });
    return r.ok ? Number(r.headers.get("content-length")) : -1;
  } catch {
    return -1;
  }
}

let done = 0;
let skipped = 0;
const failed = [];
async function put(file) {
  const key = `${prefix}/${relative(dir, file).replaceAll("\\", "/")}`;
  if ((await remoteSize(key)) === statSync(file).size) {
    skipped++;
    return;
  }
  const type = file.endsWith(".json") ? "application/json" : "application/octet-stream";
  // tileset.json は差し替えることがあるので短め、区画は長めに手元に残してもらう
  const cache = file.endsWith(".json") ? "public, max-age=600" : "public, max-age=2592000";
  for (let i = 0; i < 3; i++) {
    const r = await run(["r2", "object", "put", `${BUCKET}/${key}`, `--file="${file}"`, `--content-type=${type}`, `--cache-control="${cache}"`, "--remote"]);
    if (r.code === 0) {
      done++;
      if (done % 20 === 0) console.log(`${done} 件置いた`);
      return;
    }
    if (i === 2) failed.push(`${key}: ${r.out.slice(-200)}`);
  }
}

const queue = files.filter((f) => !f.endsWith("tileset.json"));
const workers = Array.from({ length: 4 }, async () => {
  while (queue.length) await put(queue.shift());
});
await Promise.all(workers);
if (!failed.length) await put(files.find((f) => f.endsWith("tileset.json")));
console.log({ 置いた: done, 同じなので省いた: skipped, 失敗: failed.length });
if (failed.length) {
  console.log(failed.join("\n"));
  process.exit(1);
}
console.log(`${PUBLIC}/${prefix}/tileset.json`);
