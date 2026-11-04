/**
 * 全国建物タイルから、OSM の operator（運営者）・owner（所有者）タグが付いた建物を抜き出す
 *   npx tsx scripts/tiles/osm-operators.ts <japan-buildings.pmtiles>
 * 出力: data/ingest/osm-tags/relations.json（ODbL。すべて未検証の候補）
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const ROOT = join(import.meta.dirname, "..", "..");
const file = process.argv[2];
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
const out: { cid: string; name: string | null; operator: string | null; operator_wikidata: string | null; owner: string | null; lng: number; lat: number }[] = [];
for (let x = lon2x(h.minLon); x <= lon2x(h.maxLon); x++)
  for (let y = lat2y(h.maxLat); y <= lat2y(h.minLat); y++) {
    const r = await pm.getZxy(Z, x, y);
    if (!r) continue;
    const L = new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building;
    if (!L) continue;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      const p = f.properties as Record<string, unknown>;
      if (typeof p.operator !== "string" && typeof p.owner !== "string") continue;
      const p0 = f.loadGeometry()[0]?.[0];
      if (!p0 || p0.x < 0 || p0.y < 0 || p0.x >= L.extent || p0.y >= L.extent) continue;
      out.push({
        cid: String(p.cid),
        name: typeof p.name === "string" ? p.name : null,
        operator: typeof p.operator === "string" ? p.operator : null,
        operator_wikidata: typeof p.operator_wikidata === "string" && /^Q\d+$/.test(p.operator_wikidata) ? p.operator_wikidata : null,
        owner: typeof p.owner === "string" ? p.owner : null,
        lng: Math.round((((x + p0.x / L.extent) / n) * 360 - 180) * 1e6) / 1e6,
        lat: Math.round(((Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + p0.y / L.extent)) / n))) * 180) / Math.PI) * 1e6) / 1e6,
      });
    }
  }
await fh.close();
mkdirSync(join(ROOT, "data/ingest/osm-tags"), { recursive: true });
writeFileSync(join(ROOT, "data/ingest/osm-tags/relations.json"), JSON.stringify({ extracted_at: new Date().toISOString(), license: "ODbL 1.0 (© OpenStreetMap contributors)", buildings: out }) + "\n");
const ops = new Map<string, number>();
for (const o of out) if (o.operator) ops.set(o.operator, (ops.get(o.operator) ?? 0) + 1);
console.log({ buildings: out.length, with_operator: out.filter((o) => o.operator).length, with_owner: out.filter((o) => o.owner).length, with_operator_wikidata: out.filter((o) => o.operator_wikidata).length });
console.log([...ops].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${k}:${v}`).join(" / "));
