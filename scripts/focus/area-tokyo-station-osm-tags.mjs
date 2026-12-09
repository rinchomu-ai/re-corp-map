/**
 * 東京駅周辺：OSM の建物に付いている運営・所有・設計・施工・竣工年のタグを Overpass API でまとめて取り、pending の形にする（2026-11-27 作成）
 *   node scripts/focus/area-tokyo-station-osm-tags.mjs [出力.json]
 *   出力（既定）: OS の一時フォルダの area-tokyo-station-osm.json → scripts/focus/area-tokyo-station-add.mjs で pending に追記する
 *   対象: 東京駅（35.6812,139.7671）から半径1km の建物・建物の部分。cid は OSM の要素（way/ID など）
 *   タグ → 役割: operator → 運営、owner → 所有、architect / building:architect → 設計、builder / contractor → 施工、developer → 開発
 *            start_date（数字4桁で始まるもの）→ 竣工年
 *   すでに地図にある関係（data/focus/tokyo-station.json の roles）と同じ役割・会社は出さない。
 *   出典: © OpenStreetMap contributors（ODbL 1.0）。source_url は各要素の OSM ページ
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const ROOT = join(import.meta.dirname, "..", "..");
const out = process.argv[2] ?? join(tmpdir(), "area-tokyo-station-osm.json");
const q = `[out:json][timeout:120];
(
 nwr(around:1000,35.6812,139.7671)["building"][~"^(operator|owner|architect|building:architect|builder|contractor|developer|start_date)$"~"."];
 nwr(around:1000,35.6812,139.7671)["building:part"][~"^(operator|owner|architect|building:architect|builder|start_date)$"~"."];
);
out tags;`;
const res = await fetch("https://overpass-api.de/api/interpreter", {
  method: "POST",
  headers: { "user-agent": "re-corp-map research", "content-type": "application/x-www-form-urlencoded" },
  body: "data=" + encodeURIComponent(q),
});
const els = (await res.json()).elements;
const rows = Object.fromEntries(JSON.parse(readFileSync(join(ROOT, "data/focus/tokyo-station.json"), "utf8")).rows.map((r) => [r.cid, r]));
const TAG = { operator: "operator", owner: "owner", architect: "designer", "building:architect": "designer", builder: "general_contractor", contractor: "general_contractor", developer: "developer" };
const result = {};
let nrel = 0, nyear = 0;
for (const e of els) {
  const cid = `${e.type}/${e.id}`;
  const row = rows[cid];
  if (!row) continue; // 地図で押せる建物だけ
  const t = e.tags;
  const url = `https://www.openstreetmap.org/${cid}`;
  const relations = [];
  for (const [k, role] of Object.entries(TAG)) {
    if (!t[k]) continue;
    for (const company of t[k].split(";").map((s) => s.trim()).filter(Boolean)) {
      if (row.roles[role]?.includes(company)) continue;
      relations.push({ role, company, source_url: url, note: `OSM の ${k} タグ（未確認）` });
    }
  }
  const y = /^(\d{4})/.exec(t.start_date ?? "")?.[1];
  if (!relations.length && !y) continue;
  result[cid] = { name: row.name ?? t.name ?? null, relations, memo: `OSM のタグから（${url}）` };
  if (y) (result[cid].completed_year = Number(y)), nyear++;
  nrel += relations.length;
}
writeFileSync(out, JSON.stringify(result, null, 1) + "\n");
console.log({ OSMの要素: els.length, 地区の建物: Object.keys(result).length, 関係: nrel, 竣工年: nyear, 出力: out });
