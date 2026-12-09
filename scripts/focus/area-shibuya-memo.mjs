/**
 * 渋谷駅周辺（原宿寄りを除く）で、過去の調査メモに「位置と階数が近い物件」として残っているものを
 * 「未確認」の関係として pending に起こす（2026-11-25 方針：7割の情報も使う）
 *   node scripts/focus/area-shibuya-memo.mjs   → 標準出力に JSON（area-shibuya.json に混ぜるのは呼び出し側）
 * 採用条件：マンション一覧（t23m-navi）は距離30m以内かつ階数差1以内、REIT は距離20m以内で既存の関係がない建物
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = join(import.meta.dirname, "..", "..");
const j = JSON.parse(readFileSync(join(ROOT, "data/focus/shibuya.json"), "utf8"));
const out = {};
const add = (r, rel, name) => {
  const b = (out[r.cid] ??= { name: r.name ?? name ?? null, relations: [] });
  if (!b.relations.some((x) => x.role === rel.role && x.company === rel.company)) b.relations.push(rel);
};
for (const r of j.rows) {
  if (r.lat >= 35.6635 || !r.note) continue; // 原宿・表参道寄りは別セッション
  const has = (role) => (r.roles?.[role] ?? []).length > 0;
  for (const m of r.note.matchAll(/「([^」]+)」（([^、]+)、(\d+)階、管理会社 ([^・]+)・旧分譲主 ([^・]+)・施工 ([^、]+)、(https:[^）]+)）と対応する可能性（推定・距離(\d+)m）/g)) {
    const [, nm, addr, fl, pm, dev, gc, url, dist] = m;
    if (+dist > 30 || (r.levels && Math.abs(+fl - r.levels) > 1)) continue;
    const note = `未確認（位置と階数で照合：${nm}、${addr}、${fl}階、距離${dist}m）`;
    if (gc !== "不明" && !has("general_contractor")) add(r, { role: "general_contractor", company: gc, source_url: url, note }, nm);
    if (dev !== "不明" && !has("developer")) add(r, { role: "developer", company: dev.replace(/^(.+)$/, "$1"), source_url: url, note: note + "。旧分譲主" }, nm);
    if (pm !== "不明" && pm !== "自主管理" && !has("property_manager")) add(r, { role: "property_manager", company: pm, source_url: url, note }, nm);
  }
  if (Object.keys(r.roles ?? {}).length) continue;
  for (const m of r.note.matchAll(/対応する可能性：(.+?投資法人)の「([^」]+)」（([^、]+)、住所の位置から(\d+)m。[^）]*）出典 (https?:\S+?)(?:／|$)/g)) {
    const [, reit, nm, addr, dist, url] = m;
    if (+dist > 16 || (r.levels ?? 0) < 5) continue;
    add(r, { role: "owner", company: reit, source_url: url, note: `未確認（REIT物件「${nm}」${addr} の住所位置から${dist}m）` });
  }
}
console.log(JSON.stringify(out, null, 1));
