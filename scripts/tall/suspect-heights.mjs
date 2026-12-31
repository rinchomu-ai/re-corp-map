/**
 * 名前のない高い建物から、高さの値の誤りらしいものを探す（2026-12-31）
 *   node scripts/tall/coverage.mjs 60 のあと node scripts/tall/suspect-heights.mjs 60 <出力.json>
 * 1) 標高が混ざった値：地面の標高（国土地理院）が30m以上で、高さ−標高 が2〜20m
 * 2) 隣の高い建物を拾った値：45m以内に、形が1.5倍以上大きく高さの差が1.5m以内の建物がある
 * 結果は候補だけ。空中写真などで確かめてから height-placeholders.json の hand と heights/fix.json に入れる
 */
import fs from "node:fs";
const R = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const d = R(`../re-corp-map-work/tall/coverage-${process.argv[2] ?? 60}.json`).filter((x) => !x.name), P = R("../re-corp-map-work/tall/pos40.json");
const H = new Map();
for (const f of fs.readdirSync("public/data/plateau")) if (f.endsWith(".json")) for (const [c, v] of Object.entries(R("public/data/plateau/" + f).heights ?? {})) if (v > 40 && P[c]) H.set(c, v);
const pts = Object.entries(P), out = [];
let i = 0;
const work = async () => {
  while (i < d.length) {
    const x = d[i++];
    const e = await fetch(`https://cyberjapandata2.gsi.go.jp/general/dem/scripts/getelevation.php?lon=${x.lng}&lat=${x.lat}&outtype=JSON`).then((r) => r.json()).catch(() => ({}));
    const el = Number(e.elevation);
    if (el >= 30 && x.h - el >= 2 && x.h - el <= 20) out.push({ ...x, why: "標高", el });
    const n = pts.find(([c, q]) => c !== x.cid && Math.abs(q[1] - x.lat) < 0.0005 && q[2] > x.m2 * 1.5 && Math.abs(H.get(c) - x.h) <= 1.5 && Math.hypot((q[0] - x.lng) * 91000, (q[1] - x.lat) * 111000) < 45);
    if (n) out.push({ ...x, why: "隣", near: n[0], nh: H.get(n[0]), nm2: n[1][2] });
  }
};
await Promise.all([work(), work(), work()]);
fs.writeFileSync(process.argv[3], JSON.stringify(out, null, 1));
console.log(d.length, "棟中 標高", out.filter((x) => x.why === "標高").length, "隣", out.filter((x) => x.why === "隣").length);
