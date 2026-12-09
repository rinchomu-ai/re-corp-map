/**
 * 浜松町の「名前なし」建物について、いまの OSM のタグと、建物の中・すぐ近く（8m）にある名前つきの点・住所を Overpass で取る
 *   node scripts/focus/area-hamamatsucho-osm.mjs
 * 入力：data/focus/pending/area-hamamatsucho-gaps.txt の「（名前なし）」行
 * 出力：data/focus/pending/area-hamamatsucho-osm.json（調査用。research.json には書かない）
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const lines = readFileSync(join(ROOT, "data/focus/pending/area-hamamatsucho-gaps.txt"), "utf8").split("\n");
const ids = lines.filter((l) => l.includes("（名前なし）")).map((l) => l.match(/way\/(\d+)/)?.[1]).filter(Boolean);
const out = {};
for (const id of ids) {
  const q = `[out:json][timeout:25];way(${id})->.w;.w out tags center;node(around.w:8)[~"^(name|addr:.*|brand|operator)$"~"."];out tags center;way(around.w:3)[building][~"^(name|addr:.*)$"~"."];out tags center;`;
  const res = await fetch("https://overpass-api.de/api/interpreter", {
    method: "POST",
    headers: { "User-Agent": "re-corp-map-research/1.0", "Content-Type": "application/x-www-form-urlencoded" },
    body: "data=" + encodeURIComponent(q),
  });
  if (!res.ok) { console.error(id, res.status); out[`way/${id}`] = { error: res.status }; await new Promise((r) => setTimeout(r, 5000)); continue; }
  const j = await res.json();
  const self = j.elements.find((e) => e.type === "way" && String(e.id) === id);
  out[`way/${id}`] = {
    tags: self?.tags ?? null,
    center: self?.center ?? null,
    near: j.elements.filter((e) => e !== self).map((e) => ({ type: e.type, id: e.id, tags: e.tags })),
  };
  console.log(id, JSON.stringify(self?.tags ?? {}).slice(0, 120), "近く", out[`way/${id}`].near.map((e) => e.tags.name ?? e.tags["addr:housenumber"]).join(" / ").slice(0, 150));
  await new Promise((r) => setTimeout(r, 1500));
}
writeFileSync(join(ROOT, "data/focus/pending/area-hamamatsucho-osm.json"), JSON.stringify(out, null, 1) + "\n");
