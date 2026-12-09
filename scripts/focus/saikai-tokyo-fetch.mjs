// 東京都都市整備局 市街地再開発事業の各ページを取得して work/saikai/tokyo/ に保存（同一ホスト2.5秒間隔）
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
const B = "https://www.toshiseibi.metro.tokyo.lg.jp/machizukuri/shigaichi_seibi/sai-kai/saikaihatsu";
const dir = new URL("../../../re-corp-map-work/saikai/tokyo/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
mkdirSync(dir, { recursive: true });
const UA = "re-corp-map-ingest/0.1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let idx;
if (existsSync(dir + "_index.html")) idx = readFileSync(dir + "_index.html", "utf8");
else { idx = await (await fetch(B + "/", { headers: { "User-Agent": UA } })).text(); writeFileSync(dir + "_index.html", idx); await sleep(2500); }
const slugs = [...new Set([...idx.matchAll(/saikaihatsu\/([a-z0-9_]+)"/g)].map((m) => m[1]))];
for (const s of slugs) {
  if (existsSync(dir + s + ".html")) continue;
  const r = await fetch(`${B}/${s}`, { headers: { "User-Agent": UA } });
  writeFileSync(dir + s + ".html", await r.text());
  await sleep(2500);
}
console.log(slugs.length);
