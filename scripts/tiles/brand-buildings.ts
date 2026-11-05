/**
 * 全国建物タイルの建物名をブランドの規則（scripts/lib/brands.ts）に照らし、会社の候補を作る
 *   npx tsx scripts/tiles/brand-buildings.ts <japan-buildings.pmtiles>
 * 出力: data/ingest/brands/relations.json（すべて未検証の推定）
 *
 * 会社の Wikidata ID は、参考情報に既にある同名の会社 → Wikidata の名前検索 の順に探す（見つからなければ brand:会社名）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { BRAND_RULES, brandNote, brandOf, ROLE_LABEL } from "../lib/brands";
import { isTappableCandidate } from "../../src/domain/candidateRules";

const ROOT = join(import.meta.dirname, "..", "..");
const UA = process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1";
const file = process.argv[2];

/** 会社名 → Wikidata ID */
async function companyIds(): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  const f = join(ROOT, "data/ingest/hints-full.json");
  if (existsSync(f)) {
    const h = JSON.parse(readFileSync(f, "utf8")) as { buildings: Record<string, { items: { company: string; company_wikidata: string }[] }> };
    for (const b of Object.values(h.buildings)) for (const i of b.items) if (/^Q\d+$/.test(i.company_wikidata) && !m.has(i.company)) m.set(i.company, i.company_wikidata);
  }
  for (const name of new Set(BRAND_RULES.map((b) => b.company))) {
    if (m.has(name)) continue;
    try {
      const res = await fetch(`https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=ja&uselang=ja&type=item&limit=1&search=${encodeURIComponent(name)}`, { headers: { "User-Agent": UA } });
      const j = (await res.json()) as { search?: { id: string; label?: string }[] };
      const hit = j.search?.[0];
      if (hit && hit.label?.normalize("NFKC") === name.normalize("NFKC")) m.set(name, hit.id);
    } catch (e) {
      console.error(`Wikidata 検索に失敗（${name}）: ${e}`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return m;
}

const ids = await companyIds();
const fh = await open(file, "r");
const source: Source = {
  getKey: () => file,
  getBytes: async (offset, length) => {
    const buf = Buffer.alloc(length);
    await fh.read(buf, 0, length, offset);
    return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + length) };
  },
};
const pm = new PMTiles(source);
const h = await pm.getHeader();
const Z = 14;
const n = 2 ** Z;
const lon2x = (lon: number) => Math.floor(((lon + 180) / 360) * n);
const lat2y = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
const out: { cid: string; name: string; brand: string; company: string; company_id: string; role: string; role_label: string; note: string; lng: number; lat: number }[] = [];
const perBrand = new Map<string, number>();
for (let x = lon2x(h.minLon); x <= lon2x(h.maxLon); x++)
  for (let y = lat2y(h.maxLat); y <= lat2y(h.minLat); y++) {
    const r = await pm.getZxy(Z, x, y);
    if (!r) continue;
    const L = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;
    if (!L) continue;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      const p = f.properties as Record<string, unknown>;
      if (typeof p.name !== "string") continue;
      if (!brandOf(p.name)) continue;
      const p0 = f.loadGeometry()[0]?.[0];
      if (!p0 || p0.x < 0 || p0.y < 0 || p0.x >= L.extent || p0.y >= L.extent) continue;
      const lng = (((x + p0.x / L.extent) / n) * 360 - 180);
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + p0.y / L.extent)) / n))) * 180) / Math.PI;
      const b = brandOf(p.name, lng, lat);
      if (!b) continue;
      const t = { building: typeof p.building === "string" ? p.building : null, name: p.name, height: typeof p.height === "number" ? p.height : null, levels: typeof p.levels === "number" ? p.levels : null };
      if (!isTappableCandidate(t)) continue;
      out.push({
        cid: String(p.cid),
        name: p.name,
        brand: b.brand,
        company: b.company,
        company_id: ids.get(b.company) ?? `brand:${b.company}`,
        role: b.role,
        role_label: ROLE_LABEL[b.role],
        note: brandNote(b),
        lng: Math.round(lng * 1e6) / 1e6,
        lat: Math.round(lat * 1e6) / 1e6,
      });
      perBrand.set(b.brand, (perBrand.get(b.brand) ?? 0) + 1);
    }
  }
await fh.close();
mkdirSync(join(ROOT, "data/ingest/brands"), { recursive: true });
writeFileSync(join(ROOT, "data/ingest/brands/relations.json"), JSON.stringify({ extracted_at: new Date().toISOString(), license: "建物名は ODbL 1.0 (© OpenStreetMap contributors)。会社はブランド名からの推定", buildings: out }) + "\n");
console.log({ buildings: out.length, companies_without_qid: [...new Set(out.filter((o) => o.company_id.startsWith("brand:")).map((o) => o.company))] });
console.log([...perBrand].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(" / "));
