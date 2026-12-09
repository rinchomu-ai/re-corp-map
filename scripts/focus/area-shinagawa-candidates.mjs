/**
 * 品川駅周辺：既存メモの「対応する可能性」（t23m-navi の近い物件・REIT 物件）を「未確認」の関係として pending に出す
 *   node scripts/focus/area-shinagawa-candidates.mjs > <出力.json>
 * 距離 60m 以内・社名が「不明」でないものだけ。ユーザー方針「確度7割の関係も未確認として出す」による
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const j = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "data", "focus", "shinagawa.json"), "utf8"));
const out = {};
const push = (r, x) => ((out[r.cid] ??= { name: r.name ?? undefined, relations: [] }).relations.push(x));
for (const r of j.rows) {
  const note = r.note ?? "";
  // t23m-navi：「物件名」（住所、N階、旧分譲主 X・施工 Y、URL）…距離Dm
  for (const m of note.matchAll(/物件「(.+?)」（(.+?)、(\d+)階、旧分譲主 (.+?)・施工 (.+?)、(https:\/\/t23m-navi\.jp\/\S+?)）と対応する可能性（推定・距離(\d+)m）/g)) {
    const [, name, addr, , dev, gc, url, dist] = m;
    if (+dist > 60) continue;
    const base = `未確認：地図の建物（${r.levels ?? "?"}階）を「${name}」（${addr}）と推定（距離${dist}m・階数が近い）`;
    if (!/不明/.test(dev)) push(r, { role: "developer", company: dev, source_url: url, note: `${base}。旧分譲主` });
    if (!/不明/.test(gc)) push(r, { role: "general_contractor", company: gc, source_url: url, note: `${base}。施工` });
    if (!out[r.cid]) continue;
    out[r.cid].name ??= `${name}（推定）`;
  }
  // REIT：X投資法人の「物件名」（住所、住所の位置から Dm…）出典 URL
  for (const m of note.matchAll(/対応する可能性：(.+?投資法人)の「(.+?)」（(.+?)、住所の位置から(\d+)m。[^）]*）出典 (https?:\/\/\S+?)(?:／|$)/g)) {
    const [, reit, name, addr, dist, url] = m;
    if (+dist > 60) continue;
    if (out[r.cid]?.relations.some((x) => x.company === reit)) continue;
    push(r, { role: "owner", company: reit, source_url: url, note: `未確認：地図の建物を${reit}の「${name}」（${addr}）と推定（住所の位置から${dist}m）` });
  }
}
console.log(JSON.stringify(out, null, 1));
