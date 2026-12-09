/**
 * eマンションコミュニティ（e-mansion.co.jp）の検討板・住民板のスレッドから「物件概要」を一括取得する
 *   node scripts/focus/emansion-fetch.mjs [出力フォルダ=../re-corp-map-work/emansion] [板,板,...]
 *
 * 確認済み（2026-12-10）：robots.txt は /bbs/search/・/search/ などを禁止するだけで /bbs/board/・/bbs/thread/ は可（Crawl-delay は Bingbot のみ）。
 * 利用規約に自動取得の禁止なし。物件概要の事実（所在地・売主・施工・管理）だけを取り、投稿本文は保存しない。
 * 同じホストに2秒以上あける。板の一覧 → スレッドID → 各スレッドの物件概要。途中から再開できる（threads.jsonl に追記）。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const OUT = resolve(process.argv[2] ?? join(import.meta.dirname, "..", "..", "..", "re-corp-map-work", "emansion"));
const BOARDS = (process.argv[3] ?? "23ku,tokyo,yokohama,chiba,saitama,ibaraki,sapporo,sendai,nagoya,osaka,hyogo,kansai,nara,hiroshima,fukuoka,resident_tokyo,resident_kanagawa,resident_kanto,resident_st,resident_tokai,resident_kansai,resident_tsk").split(",");
const UA = "re-corp-map-research/0.1";
const GAP = 2000;
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;
async function get(url) {
  for (let a = 0; a < 3; a++) {
    const w = last + GAP - Date.now();
    if (w > 0) await sleep(w);
    last = Date.now();
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000) });
      if (res.status === 404) return "";
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.text();
    } catch (e) {
      if (a === 2) { console.error("失敗", url, String(e).slice(0, 80)); return null; }
      await sleep(5000 * (a + 1));
    }
  }
}

// 1. 板の一覧 → スレッドID
const idsFile = join(OUT, "ids.json");
const ids = existsSync(idsFile) ? JSON.parse(readFileSync(idsFile, "utf8")) : { done: {}, ids: {} };
for (const b of BOARDS) {
  if (ids.done[b]) continue;
  for (let p = 1; p <= 400; p++) {
    const html = await get(`https://www.e-mansion.co.jp/bbs/board/${b}/${p > 1 ? p + "/" : ""}`);
    if (html === null) break;
    const found = [...new Set([...html.matchAll(/\/bbs\/thread\/(\d+)\//g)].map((m) => m[1]))];
    let fresh = 0;
    for (const id of found) if (!(id in ids.ids)) { ids.ids[id] = b; fresh++; }
    if (found.length < 5 || fresh === 0) break;
    if (p % 10 === 0) writeFileSync(idsFile, JSON.stringify(ids));
  }
  ids.done[b] = true;
  writeFileSync(idsFile, JSON.stringify(ids));
  console.error(`板 ${b}：累計スレッド ${Object.keys(ids.ids).length}`);
}

// 2. 各スレッドの物件概要
const tf = join(OUT, "threads.jsonl");
const have = new Set(existsSync(tf) ? readFileSync(tf, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).id) : []);
const decode = (s) => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&quot;/g, '"');
let n = 0, withCo = 0;
for (const id of Object.keys(ids.ids)) {
  if (have.has(id)) continue;
  const html = await get(`https://www.e-mansion.co.jp/bbs/thread/${id}/`);
  if (html === null) continue;
  const t = decode(html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]*>/g, "|")).replace(/\s+/g, " ").replace(/\|( ?\|)+/g, "|");
  const i = t.indexOf("物件概要|所在地");
  const o = i < 0 ? "" : t.slice(i, t.indexOf("掲示板に戻る", i) > 0 ? t.indexOf("掲示板に戻る", i) : i + 3000);
  const f = (k) => (o.match(new RegExp(`\\|${k}\\|([^|]+)`)) ?? [])[1]?.trim() ?? "";
  const title = (html.match(/<title>([^<]*)</) ?? [])[1]?.trim() ?? "";
  const rec = { id, board: ids.ids[id], title, addr: f("所在地"), type: f("種別"), floors: (o.match(/地上(\d+)階/) ?? [])[1] ?? "", done: (o.match(/完成時期：([^|]+)/) ?? [])[1]?.trim() ?? "", seller: f("売主・販売代理") || f("売主"), gc: f("施工会社"), manager: f("管理会社") };
  appendFileSync(tf, JSON.stringify(rec) + "\n");
  n++; if (rec.seller || rec.gc || rec.manager) withCo++;
  if (n % 100 === 0) console.error(`スレッド ${n}件（会社あり ${withCo}）`);
}
console.error("終わり", { 新規: n, 会社あり: withCo });
