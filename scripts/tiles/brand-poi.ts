/**
 * 「中の施設名から推定した建物名」（ホテル名など）にもブランドの規則を当て、運営会社などの候補を作る
 *   npx tsx scripts/tiles/brand-poi.ts
 *
 * - 対象は poi-names.json のうち、建物名として使える施設（poiLabel の asName）だけ
 * - 会社の ID は brand-buildings.ts の出力（relations.json）に同じ会社があればそれを使う。なければ brand:会社名
 * 出力: data/ingest/brands/relations-poi.json（publish.ts が relations.json と同じ形で読む。すべて未検証の推定）
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brandNote, brandOf, ROLE_LABEL } from "../lib/brands";
import { poiLabel, type Poi } from "../../src/domain/poiNames";

const ROOT = join(import.meta.dirname, "..", "..");
const pn: Record<string, { lng: number; lat: number; pois: Poi[] }> = JSON.parse(readFileSync(join(ROOT, "data/ingest/osm/poi-names.json"), "utf8")).buildings;
const base = join(ROOT, "data/ingest/brands/relations.json");
const ids = new Map<string, string>();
if (existsSync(base)) for (const b of JSON.parse(readFileSync(base, "utf8")).buildings as { company: string; company_id: string }[]) ids.set(b.company, b.company_id);

const out = [];
for (const [cid, b] of Object.entries(pn)) {
  const l = poiLabel(b.pois);
  if (!l?.asName) continue;
  const r = brandOf(l.label, b.lng, b.lat);
  if (!r) continue;
  out.push({
    cid,
    name: l.label,
    brand: r.brand,
    company: r.company,
    company_id: ids.get(r.company) ?? `brand:${r.company}`,
    role: r.role,
    role_label: ROLE_LABEL[r.role],
    note: `${brandNote(r)}（建物名は未登録。中の施設名「${l.label}」から）`,
    lng: b.lng,
    lat: b.lat,
  });
}
writeFileSync(join(ROOT, "data/ingest/brands/relations-poi.json"), JSON.stringify({ extracted_at: new Date().toISOString(), license: "施設名は ODbL 1.0 (© OpenStreetMap contributors)。会社はブランド名からの推定", buildings: out }) + "\n");
const per = new Map<string, number>();
for (const o of out) per.set(o.company, (per.get(o.company) ?? 0) + 1);
console.log({ buildings: out.length });
console.log([...per].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, v]) => `${k}:${v}`).join(" / "));
