/**
 * 大阪府住宅供給公社（スマリオ）の団地一覧 → ../re-corp-map-work/kosha/osaka.json [{name,addr,url}]
 * /oph-search/list/?p=N を2秒おきに辿る（募集中の団地のみ載る）
 */
import { writeFileSync } from "node:fs";
const out = [], seen = new Set();
for (let p = 1; p <= 60; p++) {
  const u = `https://www.osaka-kousha.or.jp/oph-search/list/?p=${p}`;
  const h = await (await fetch(u, { headers: { "User-Agent": "re-corp-map-ingest/0.1" } })).text();
  const parts = h.split('<h2 class="name">').slice(1);
  if (!parts.length) break;
  for (const s of parts) {
    const name = s.match(/^([^<]*)</)?.[1].trim();
    const addr = s.match(/<th>住所<\/th>\s*<td>([^<]*)</)?.[1].trim();
    if (name && addr && !seen.has(name)) { seen.add(name); out.push({ name, addr, url: u }); }
  }
  await new Promise((r) => setTimeout(r, 2000));
}
writeFileSync("../re-corp-map-work/kosha/osaka.json", JSON.stringify(out, null, 1));
console.log(out.length);
