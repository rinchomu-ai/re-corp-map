/**
 * 定期更新のメニュー（ops\メニュー.cmd をダブルクリックで起動）
 * 中身は ops/run.mjs を呼ぶだけ。コマンドで直接使うときは ops/README.md を参照
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";

const ROOT = join(import.meta.dirname, "..");
const QUEUE = join(ROOT, "ops/state/queue");
const REVIEW = join(ROOT, "ops/state/review");
const rl = createInterface({ input: process.stdin, output: process.stdout });
const run = (...a) => spawnSync(process.execPath, [join(ROOT, "ops/run.mjs"), ...a], { cwd: ROOT, stdio: "inherit" });
const queue = () => (existsSync(QUEUE) ? readdirSync(QUEUE).filter((f) => f.endsWith(".json")) : []);

async function pick(list, label) {
  if (!list.length) {
    console.log(`  ${label}はありません`);
    return null;
  }
  list.forEach((f, i) => console.log(`  ${i + 1}. ${f}`));
  const a = Number(await rl.question("番号："));
  return list[a - 1] ?? null;
}

for (;;) {
  console.log(`
==== 建物と企業の関係：定期更新 ====
  1. いまの状態を見る
  2. 期限が来たものを取得して点検（自動実行と同じ）
  3. 取得元を選んで、今すぐ取得して点検
  4. 点検結果を開く
  5. 点検を通った分を反映する（テスト・ビルド・コミットまで）
  6. 毎日の自動実行を登録する（10時。取得と点検だけ）
  7. 毎日の自動実行を解除する
  0. 終わる`);
  const c = (await rl.question("番号：")).trim();
  if (c === "0" || c === "") break;
  if (c === "1") run("status");
  if (c === "2") run("auto");
  if (c === "3") {
    const srcs = Object.keys(JSON.parse(readFileSync(join(ROOT, "ops/sources.json"), "utf8")).sources);
    const s = await pick(srcs, "取得元");
    if (s === "condo") {
      const p = (await rl.question("範囲（例：神奈川県,埼玉県。空なら東京都と関東6県すべて）：")).trim();
      run("fetch", "condo", ...(p ? [`--pref=${p}`] : []));
    } else if (s) run("fetch", s);
  }
  if (c === "4") {
    const f = await pick(queue(), "点検待ち");
    if (f) spawnSync("cmd", ["/c", "start", "", join(REVIEW, f.replace(/\.json$/, ".md"))], { stdio: "ignore" });
  }
  if (c === "5") {
    const f = await pick(queue(), "点検待ち");
    if (f) {
      const keep = (await rl.question("保留のうち入れる建物（cid をカンマ区切り。空なら保留はすべて入れない）：")).trim();
      const drop = (await rl.question("ほかに外す建物（cid をカンマ区切り。空ならなし）：")).trim();
      run("approve", f, ...(keep ? [`--keep=${keep}`] : []), ...(drop ? [`--drop=${drop}`] : []));
    }
  }
  if (c === "6" || c === "7") {
    spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(ROOT, "ops/schedule.ps1"), ...(c === "7" ? ["-Remove"] : [])], { stdio: "inherit" });
  }
}
rl.close();
