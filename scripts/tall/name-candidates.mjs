/**
 * 名前のない高層（tall-23ku-gaps.json の名前なし・まだ名前の推定がないもの）に、近くにある建物記録の「照合できなかった」記事を候補として並べる
 *   node scripts/tall/name-candidates.mjs   （先に tall-23ku-tatemono.mjs を流して %TEMP% に miss と gsi-geocode.json がある状態で）
 * 出力: data/curated/tall-name-candidates.json（管理ページの「未確認の名前」に、候補つきで出る。scripts/tall/unconfirmed.ts が読む）
 */
import fs from "node:fs";
import { join } from "node:path";
const T = process.env.TEMP ?? "/tmp", R = join(import.meta.dirname, "..", "..");
const rd = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const gaps = rd(join(R, "data/focus/pending/tall-23ku-gaps.json")).buildings.filter((b) => !b.name);
const tn = rd(join(R, "data/ingest/osm/tall-names.json")).buildings, cu = rd(join(R, "data/curated/tall-research-names.json")).buildings;
const miss = rd(T + "/tall-23ku-tatemono-miss.json"), geo = rd(T + "/tatemono-cache/gsi-geocode.json");
const field = (t, k) => t.match(new RegExp(`(?:^|\n)\s*${[...k].join("[ 　]*")}[ 　]*[／/:：][ 　]*([^\n]+)`))?.[1]?.trim();
const recs = [];
for (const m of miss) {
  const addr = m.addr ?? field(m.text ?? "", "所在地"); if (!addr) continue;
  const q = addr.replace(/〒S+s*/, "").split(/[、（(]/)[0].trim(); const pt = geo[q]; if (!pt) continue;
  const text = m.text ?? "";
  recs.push({ name: m.name ?? field(text, "名称") ?? m.title, pt, fl: Number(text.match(/地上(\d+)階/)?.[1]) || null, done: field(text, "竣工"), addr: q, url: m.url });
}
const dist = (a, b) => Math.hypot((a[0] - b[0]) * 111000 * Math.cos((35.66 * Math.PI) / 180), (a[1] - b[1]) * 111000);
const out = {};
for (const b of gaps) {
  if (tn[b.cid] || cu[b.cid]) continue;
  const c = recs.map((r) => ({ r, d: dist(r.pt, [b.lng, b.lat]) })).filter((x) => x.d < 150 && (!b.levels || !x.r.fl || Math.abs(x.r.fl - b.levels) <= 3) && (x.r.fl ?? 99) >= 8).sort((a, b) => a.d - b.d).slice(0, 4);
  if (!c.length) continue;
  out[b.cid] = {
    lng: b.lng, lat: b.lat,
    where: `${b.ward}${b.town}。${b.height ? `高さ${b.height}m` : "高さは地図にない"}${b.levels ? `・${b.levels}階` : "（階数は地図にない）"}。地図に名前がない（地図で見るから位置を確かめられます）`,
    candidates: c.map(({ r, d }) => ({ name: r.name, note: `約${Math.round(d)}m離れた記録。所在地 ${r.addr}${r.fl ? `・地上${r.fl}階` : ""}${r.done ? `・竣工${r.done}` : ""}（建物記録）` })),
    sources: [...new Set(c.map((x) => x.r.url).filter(Boolean))].slice(0, 3),
  };
}
fs.writeFileSync(join(R, "data/curated/tall-name-candidates.json"), JSON.stringify(out, null, 1) + "\n");
console.log({ 名前なし: gaps.length, 候補つき: Object.keys(out).length });
