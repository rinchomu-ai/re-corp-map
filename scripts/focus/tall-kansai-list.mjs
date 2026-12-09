// 関西（大阪・京都・兵庫・奈良・滋賀・和歌山）の高さ50m以上（不明なら15階以上）で、施工・開発・所有・設計のどれかが未確認の建物一覧
//   node scripts/focus/tall-kansai-list.mjs → data/focus/pending/tall-kansai-gaps.json
import fs from "fs";
const rs = JSON.parse(fs.readFileSync("data/focus/research.json", "utf8")).buildings;
const R = ["general_contractor", "developer", "owner", "designer"];
const out = [];
for (const p of ["osaka", "kyoto", "hyogo", "nara", "shiga", "wakayama"]) {
  const d = JSON.parse(fs.readFileSync(`data/focus/${p}.json`, "utf8"));
  for (const r of d.rows) {
    if (!((r.height || 0) >= 50 || (r.height == null && (r.levels || 0) >= 15))) continue;
    const have = new Set(Object.keys(r.roles || {}));
    const rr = rs[r.cid];
    for (const x of rr?.relations ?? []) have.add(x.role === "operator" ? "owner" : x.role);
    if (have.has("operator")) have.add("owner");
    const unk = new Set(rr?.unknown ?? []);
    const missing = R.filter((k) => !have.has(k));
    if (!missing.length) continue;
    out.push({ cid: r.cid, name: r.name, pref: p, height: r.height, levels: r.levels, lng: r.lng, lat: r.lat, missing, have: [...have], searched_unknown: missing.filter((k) => unk.has(k)) });
  }
}
out.sort((a, b) => (b.height ?? (b.levels ?? 0) * 3.5) - (a.height ?? (a.levels ?? 0) * 3.5));
fs.writeFileSync("data/focus/pending/tall-kansai-gaps.json", JSON.stringify({ about: "関西の高さ50m以上（高さ不明は15階以上）で施工・開発・所有・設計のどれかが未確認の建物", buildings: out }, null, 1));
console.log(out.length, out.filter((b) => b.name).length, out.filter((b) => b.missing.includes("general_contractor")).length);
console.log(out.slice(0, 40).map((b) => `${b.height ?? b.levels + "F"} ${b.name} ${b.missing.join(",")} [${b.searched_unknown}]`).join("\n"));
