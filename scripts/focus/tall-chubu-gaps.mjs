// 中部・東海10県の高さ50m以上（不明は15階以上）で、施工・開発・所有・設計のどれかが未確認の建物を一覧にする
import fs from "node:fs";
const P = ["aichi","gifu","mie","shizuoka","nagano","yamanashi","niigata","toyama","ishikawa","fukui"];
const R = JSON.parse(fs.readFileSync("data/focus/research.json","utf8")).buildings;
const ROLES = ["general_contractor","developer","owner","designer"];
const out = [];
for (const p of P) {
  const d = JSON.parse(fs.readFileSync(`data/focus/${p}.json`,"utf8"));
  for (const x of d.rows) {
    if (!(x.height >= 50 || (x.height == null && x.levels >= 15))) continue;
    const have = new Set(Object.keys(x.roles ?? {}));
    const rb = R[x.cid];
    for (const r of rb?.relations ?? []) have.add(r.role);
    const missing = ROLES.filter((r) => !have.has(r));
    if (!missing.length) continue;
    const searched = rb ? { unknown: rb.unknown ?? [], memo: rb.memo ?? null } : null;
    out.push({ cid: x.cid, name: x.name, pref: p, height: x.height, levels: x.levels, lng: x.lng, lat: x.lat, missing, have: [...have], searched });
  }
}
out.sort((a, b) => (b.height ?? b.levels * 3.3) - (a.height ?? a.levels * 3.3));
fs.writeFileSync("data/focus/pending/tall-chubu-gaps.json", JSON.stringify({ about: "中部・東海10県の高さ50m以上（不明は15階以上）で施工・開発・所有・設計のどれかが未確認", buildings: out }, null, 1));
const core = out.filter((b) => b.missing.some((m) => m === "general_contractor" || m === "developer"));
console.log(out.length, core.length);
