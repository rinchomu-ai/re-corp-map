// 1棟ずつのウェブ検索で分かった持ち主・運営・分譲主を data/ingest/web/nocolor-web.json に足す（publish.ts が読む。すべて未確認）
//   node scripts/focus/nocolor-web-add.mjs <追加分.json>
//   追加分: [{ cid, name, lng, lat, role: "owner"|"operator"|"developer", company, url, note }]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
const ROOT = join(import.meta.dirname, "..", "..");
const OUT = join(ROOT, "data/ingest/web/nocolor-web.json");
const LABEL = { owner: "所有者", operator: "運営者", developer: "開発・事業主" };
const file = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { buildings: [] };
const add = JSON.parse(readFileSync(process.argv[2], "utf8"));
let n = 0;
for (const a of add) {
  let b = file.buildings.find((x) => x.osm_cid === a.cid);
  if (!b) file.buildings.push((b = { title: a.name, url: a.url ?? "", wikidata_item: null, lng: a.lng, lat: a.lat, located_by: "建物名", osm_cid: a.cid, osm_name: a.name, relations: [], review_flags: [], source: "official_site" }));
  if (b.relations.some((r) => r.role === a.role && r.company === a.company)) continue;
  b.relations.push({ role: a.role, label: LABEL[a.role], company: a.company, company_id: `web:${a.company}`, jv: null });
  b.review_flags.push(`ウェブ検索「${a.name}」で確認：${LABEL[a.role]}=${a.company}${a.note ? `（${a.note}）` : ""}（未確認）`);
  if (!b.url && a.url) b.url = a.url;
  n++;
}
mkdirSync(dirname(OUT), { recursive: true });
file.updated_at = new Date().toISOString();
writeFileSync(OUT, JSON.stringify(file, null, 1) + "\n");
console.log({ 追加: n, 建物数: file.buildings.length });
