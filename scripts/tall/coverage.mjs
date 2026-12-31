/**
 * 高さ40m超の建物の網羅率を数える（2026-12-31 ユーザー指示「高さ40m超えの建物は95%網羅っていいたい」）
 *   node scripts/tall/coverage.mjs [高さ=40]
 * 数える範囲：国の実測（PLATEAU）・県の測量の高さがある建物（public/data/plateau）。高さの分からない建物は入らない
 * 網羅＝名前があり、会社（施工・開発・所有・運営・管理・設置者のどれか）が1つ以上。入居だけ・設計だけは会社に数えない
 * 出力: ../re-corp-map-work/tall/coverage.json（足りない建物の一覧）と、都道府県ごとの表
 */
import fs from "node:fs";
const MIN = Number(process.argv[2] ?? 40);
const rd = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const h = new Map(), PL = "public/data/plateau";
let extra = 0;
for (const f of fs.readdirSync(PL)) {
  if (f.endsWith("-extra.geojson")) for (const x of rd(`${PL}/${f}`).features) if (x.properties.h > MIN) extra++;
  if (!f.endsWith(".json")) continue;
  const j = rd(`${PL}/${f}`);
  if (j.heights) for (const [c, v] of Object.entries(j.heights)) if (v > MIN) h.set(c, { v, src: f });
}
const names = new Map(), pos = new Map();
for (const [n, l] of Object.entries(rd("../re-corp-map-work/out/osm-name-index.json"))) for (const x of l) if (h.has(x.cid)) names.set(x.cid, n), pos.set(x.cid, [x.lng, x.lat]);
const I = rd("public/data/hints/index.json");
const OK = new Set(["general_contractor", "developer", "owner", "operator", "property_manager", "other"]);
const out = [], area = {};
let nm = 0, co = 0, both = 0, dev3 = 0, res = 0;
for (const [cid, { v, src }] of h) {
  const b = I.buildings[cid], name = names.get(cid) ?? b?.[0] ?? null;
  const roles = new Set((b?.[4] ?? []).map((r) => I.roles[r[1]][0]).filter((r) => OK.has(r)));
  if (name) nm++;
  if (roles.size) co++;
  if (name && roles.size) both++;
  if (roles.has("general_contractor") || roles.has("developer") || roles.has("owner")) dev3++;
  const a = (area[src.replace(/-.*|\.json$/g, "")] ??= [0, 0]);
  a[0]++;
  if (name && roles.size) a[1]++;
  else out.push({ cid, h: v, name, src, pos: pos.get(cid) ?? null });
}
const pc = (n) => `${n}（${((n / h.size) * 100).toFixed(1)}%）`;
console.log({ 高さ: `${MIN}m超`, 建物: h.size, 名前あり: pc(nm), 会社あり: pc(co), "名前も会社もあり": pc(both), "施工・開発・所有のどれか": pc(dev3), 地図に形がない実測の建物: extra });
console.log(Object.entries(area).sort((a, b) => b[1][0] - a[1][0]).slice(0, 25).map(([k, [n, o]]) => `${k} ${o}/${n} ${Math.round((o / n) * 100)}%`).join("\n"));
fs.mkdirSync("../re-corp-map-work/tall", { recursive: true });
fs.writeFileSync("../re-corp-map-work/tall/coverage.json", JSON.stringify(out));
