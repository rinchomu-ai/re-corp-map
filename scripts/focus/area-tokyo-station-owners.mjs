/**
 * 東京駅周辺：オフィスビルの持ち主・貸主の公式な物件一覧ページを読み、地区内の建物名が載っているかを調べる（2026-11-25 作成）
 *   node scripts/focus/area-tokyo-station-owners.mjs <取得先.json> [出力.json]
 *   取得先.json: [[会社名, 役割(owner|operator|property_manager|developer), URL], ...]
 *   地区の建物: data/focus/tokyo-station.json（npx tsx scripts/focus/area-gaps.ts --area=tokyo-station の出力）
 *   ページはキャッシュ（環境変数 CACHE_DIR、既定は OS の一時フォルダ）に置き、同じホストには1.5秒以上空けて読む。
 *   出力は候補の一覧（人が確かめてから pending に入れる）。本文は保存せず、建物名・会社名・URL だけを使う。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";

const ROOT = join(import.meta.dirname, "..", "..");
const [srcPath, outPath] = process.argv.slice(2);
const sources = JSON.parse(readFileSync(srcPath, "utf8"));
const CACHE = process.env.CACHE_DIR ?? join(tmpdir(), "rcm-area-tokyo-station-owners");
mkdirSync(CACHE, { recursive: true });

const norm = (s) =>
  s.normalize("NFKC").toLowerCase().replace(/[\s　・･\-－ー‐―〜~()（）「」『』.,、。]/g, "").replace(/ビルヂング|ビルディング|building|bldg/g, "ビル");
const area = JSON.parse(readFileSync(join(ROOT, "data/focus/tokyo-station.json"), "utf8"));
const GENERIC = new Set(["新館", "本館", "別館", "共同ビル", "三井ビル", "アサヒビル"]);
const names = area.rows
  .filter((r) => r.name && !/が入る建物$/.test(r.name) && !GENERIC.has(r.name))
  .map((r) => ({ cid: r.cid, name: r.name, n: norm(r.name), levels: r.levels, roles: Object.keys(r.roles) }))
  .filter((x) => x.n.length >= 4);

const last = {};
async function get(url) {
  const f = join(CACHE, createHash("md5").update(url).digest("hex") + ".html");
  if (existsSync(f)) return readFileSync(f, "utf8");
  const host = new URL(url).host;
  const wait = (last[host] ?? 0) + 1500 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last[host] = Date.now();
  try {
    const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (research; re-corp-map)" } });
    const t = r.ok ? await r.text() : "";
    writeFileSync(f, t);
    return t;
  } catch {
    return "";
  }
}
const text = (h) => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&amp;/g, " ");

const hits = [];
for (const [company, role, url] of sources) {
  const t = norm(text(await get(url)));
  if (!t) {
    console.error("読めず", url);
    continue;
  }
  for (const b of names) if (t.includes(b.n)) hits.push({ cid: b.cid, name: b.name, levels: b.levels, has: b.roles, company, role, url });
}
const out = outPath ?? join(CACHE, "hits.json");
writeFileSync(out, JSON.stringify(hits, null, 1) + "\n");
for (const h of hits) console.log([h.cid, h.name, h.levels, h.has.join("/"), h.company, h.role, h.url].join("\t"));
console.error({ 候補: hits.length, 出力: out });
