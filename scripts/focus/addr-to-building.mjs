/**
 * 1棟ずつ調べた「建物名・番地まである住所・会社」を、国土地理院の住所検索 → 点を含む地図の建物に当てて、merge-research.mjs に渡す形にする（2026-12-17）
 *   node scripts/focus/addr-to-building.mjs <入力.json：[{name, addr, company, role, source_url, note}]> <出力.json>
 * - 番地（○-○）まである住所だけ使う（丁目までだと別の建物に当たる）
 * - 地図の建物に別の名前があるときは入れずに「保留」として出力の _held に残す（点が隣の建物に落ちていることがある）
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [inp, outp] = process.argv.slice(2);
const list = JSON.parse(readFileSync(inp, "utf8")).filter((x) => /\d+[-－ー−‐]\d+|\d+番地?\d*|\d+号/.test(x.addr.normalize("NFKC")));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pts = [], keep = [];
for (const it of list) {
  const r = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(it.addr)}`).then((r) => r.json()).catch(() => null);
  await sleep(300);
  const g = r?.[0];
  if (!g) { console.log("住所が見つからない", it.name, it.addr); continue; }
  pts.push(g.geometry.coordinates);
  keep.push(it);
}
const W = join(process.env.TEMP ?? "/tmp", "addr-to-building");
mkdirSync(W, { recursive: true });
writeFileSync(join(W, "pts.json"), JSON.stringify(pts));
execFileSync(process.execPath, [join(import.meta.dirname, "../../node_modules/tsx/dist/cli.mjs"), join(import.meta.dirname, "tiles-at.ts"), join(W, "pts.json"), join(W, "at.json")], { stdio: "inherit", env: { ...process.env, NEAR_PX: "30" } }); // 住所の点は道路の上に落ちることがあるので、約18mまでの一番近い建物
const at = JSON.parse(readFileSync(join(W, "at.json"), "utf8"));
const n = (s) => (s ?? "").normalize("NFKC").replace(/[\s・･\-ー]/g, "").toLowerCase();
const out = { _held: [] };
keep.forEach((it, i) => {
  const b = at[i];
  if (!b) return out._held.push({ ...it, why: "点に建物がない", lng: pts[i][0], lat: pts[i][1] });
  if (b.name && !n(b.name).includes(n(it.name).slice(0, 6)) && !n(it.name).includes(n(b.name).slice(0, 6))) return out._held.push({ ...it, why: `地図の建物の名前が「${b.name}」`, cid: b.cid });
  const e = (out[b.cid] ??= { name: b.name ?? it.name, lng: pts[i][0], lat: pts[i][1], relations: [], unknown: [] });
  e.relations.push({ role: it.role, company: it.company, source_url: it.source_url, note: `${it.note}。住所「${it.addr}」の位置で地図の建物に対応${b.name ? "" : "（地図の建物は名前なし）"}・未確認` });
});
const held = out._held;
delete out._held;
writeFileSync(outp, JSON.stringify(out, null, 1) + "\n");
writeFileSync(outp.replace(/\.json$/, "-held.json"), JSON.stringify(held, null, 1) + "\n");
console.log({ 入力: list.length, 建物: Object.keys(out).length, 保留: held.length });
for (const h of held) console.log(" 保留", h.name, h.why);
