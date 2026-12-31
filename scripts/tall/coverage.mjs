/**
 * 高さ40m超の建物の網羅率を数える（2026-12-31 ユーザー指示「高さ40m超えの建物は95%網羅っていいたい」）
 *   npx tsx scripts/tall/tall-pos.ts（位置。地図のデータを替えたとき）→ node scripts/tall/coverage.mjs [高さ=40]
 * 数える範囲：国の実測（PLATEAU）・県の測量の高さがある建物（public/data/plateau）。高さの分からない建物は入らない
 * 網羅＝名前があり、会社（施工・開発・所有・運営・管理・設置者のどれか）が1つ以上。入居だけ・設計だけは会社に数えない
 * 出力: ../re-corp-map-work/tall/coverage-<高さ>.json（足りない建物の一覧）と、都道府県ごとの表
 */
import fs from "node:fs";
const MIN = Number(process.argv[2] ?? 40);
const rd = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const h = new Map(), PL = "public/data/plateau";
let extra = 0;
for (const f of fs.readdirSync(PL)) {
  if (f.endsWith("-extra.geojson")) for (const x of rd(`${PL}/${f}`).features) if (x.properties.h > MIN && x.properties.h < 700) extra++;
  if (!f.endsWith(".json")) continue;
  const j = rd(`${PL}/${f}`);
  if (j.heights) for (const [c, v] of Object.entries(j.heights)) if (v > MIN) h.set(c, { v, src: f });
}
const POS = rd("../re-corp-map-work/tall/pos40.json"); // tall-pos.ts。仮の値の建物はここに入らない
const FIX = new Set(rd(`public/data/heights/fix.json`).cids); // 値の誤りと分かり、地図でも使わない高さ
for (const c of [...h.keys()]) if (!POS[c] || FIX.has(c)) h.delete(c);
const SHOP = /^(?:セブン|ローソン|ファミリーマート|ミニストップ|スターバックス|ドトール|タリーズ|サイゼリヤ|なか卯|日高屋|ドコモショップ|ツルハ|エニタイム|.*(?:デッキ|駐車場|駐輪場|展望台)|[a-zA-Z\d]*号?棟|.{0,2}タワー?棟)/;
const names = new Map();
for (const [n, l] of Object.entries(rd("../re-corp-map-work/out/osm-name-index.json"))) if (!SHOP.test(n)) for (const x of l) if (h.has(x.cid)) names.set(x.cid, n);
const I = rd("public/data/hints/index.json");
const OV = rd("public/data/name-overrides.json").names;
const OK = new Set(["general_contractor", "developer", "owner", "operator", "property_manager", "other"]);
// 1つの建物が地図で細かく分かれているもの（高さの値が同じで、120m以内）は1棟に数える
const byH = new Map(), up = new Map();
const find = (c) => { while (up.get(c) !== c) c = up.get(c); return c; };
for (const [c, { v }] of h) up.set(c, c), (byH.get(v) ?? byH.set(v, []).get(v)).push(c);
for (const l of byH.values()) {
  l.sort((a, b) => POS[a][1] - POS[b][1]);
  for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
    const dy = (POS[l[j]][1] - POS[l[i]][1]) * 111000;
    if (dy > 120) break;
    if (Math.hypot(dy, (POS[l[j]][0] - POS[l[i]][0]) * 91000) <= 120) up.set(find(l[j]), find(l[i]));
  }
}
const groups = new Map();
for (const c of h.keys()) { const r = find(c); (groups.get(r) ?? groups.set(r, []).get(r)).push(c); }
const out = [], area = {};
let nm = 0, co = 0, both = 0, dev3 = 0;
for (const l of groups.values()) {
  l.sort((a, b) => POS[b][2] - POS[a][2]); // 大きい形を代表に
  const { v, src } = h.get(l[0]);
  const name = l.map((c) => OV[c] ?? I.buildings[c]?.[0] ?? names.get(c)).find((n) => n && !SHOP.test(n)) ?? null;
  const roles = new Set(l.flatMap((c) => (I.buildings[c]?.[4] ?? []).map((r) => I.roles[r[1]][0])).filter((r) => OK.has(r)));
  if (name) nm++;
  if (roles.size) co++;
  if (name && roles.size) both++;
  if (roles.has("general_contractor") || roles.has("developer") || roles.has("owner")) dev3++;
  const a = (area[src.replace(/-.*|\.json$/g, "")] ??= [0, 0]);
  a[0]++;
  if (name && roles.size) a[1]++;
  else out.push({ cid: l[0], h: v, name, src, lng: POS[l[0]][0], lat: POS[l[0]][1], m2: POS[l[0]][2], parts: l.length });
}
const N = groups.size, pc = (n) => `${n}（${((n / N) * 100).toFixed(1)}%）`;
console.log({ 高さ: `${MIN}m超`, 建物: N, 名前あり: pc(nm), 会社あり: pc(co), "名前も会社もあり": pc(both), "施工・開発・所有のどれか": pc(dev3), 地図に形がない実測の建物: extra });
console.log(Object.entries(area).sort((a, b) => b[1][0] - a[1][0]).slice(0, 25).map(([k, [n, o]]) => `${k} ${o}/${n} ${Math.round((o / n) * 100)}%`).join("\n"));
fs.mkdirSync("../re-corp-map-work/tall", { recursive: true });
fs.writeFileSync(`../re-corp-map-work/tall/coverage-${MIN}.json`, JSON.stringify(out));
