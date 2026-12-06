/**
 * 全国の建物タイルから、建物名にブランド（data/curated/brands.json の表。name-brand-hints.mjs が読む）が入っていて、
 * 地図の参考情報がまだない建物を取り出し、ブランドの会社を「開発・事業主」として付ける（2026-12-03 ユーザー指示「マンションブランドから建物を足して」）
 *   npx tsx scripts/tiles/brand-all.ts [japan-buildings.pmtiles]
 * これまでのブランド推定（nocolor-name.ts）は、ほかの情報がすでにある建物にしか付けていなかった
 * 出力: data/ingest/name-inferred/brand-all.json（publish.ts が一覧型として読む。すべて未確認）
 */
import { open } from "node:fs/promises";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const ROOT = join(import.meta.dirname, "..", "..");
const file = process.argv[2] ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const { inferBrandCompany } = (await import(pathToFileURL(join(ROOT, "scripts/focus/name-brand-hints.mjs")).href)) as {
  inferBrandCompany: (name: string, lng?: number, lat?: number) => { company: string; brand: string; basisUrl: string; role: string; category: string };
};
const hints = JSON.parse(readFileSync(join(ROOT, "public/data/hints/index.json"), "utf8")).buildings as Record<string, unknown>;
// 前回この仕組みで付けた建物は、索引に入っていても計算し直す（飛ばすと、表を直しても前回の分が消えた。2026-12-06）
const OUT_FILE = join(ROOT, "data/ingest/name-inferred/brand-all.json");
const prevCids = new Set((existsSync(OUT_FILE) ? (JSON.parse(readFileSync(OUT_FILE, "utf8")).buildings as { osm_cid: string }[]) : []).map((b) => b.osm_cid));

// 地図の調査データ（マンションナビなどの分譲会社）から、建物名の頭の言葉で分譲会社がほぼ決まるもの（ブランド）を見つける（2026-12-03）。
// 頭の言葉は4文字以上、8棟以上で9割以上が同じ会社。ありふれた言葉（コープ・ヒルズ・ライフなど）は、別の会社の建物を拾うので使わない
const GENERIC = /^(コープ|ヒルズ|ライフ|カーサ|エクセレント|アメニティ|シャルム|クレール|アーデル|ピアース|ステイツ|アルス|メイツ|コスモ|グランコート|ロイヤルマンション|ロイヤルガーデン|ロイヤルシャトー|ハイネス|グリーンタウン|シティライフ|エバーグリーン|リバーガーデン|インペリアル|カルム|スカイコート|グランドパレス|アーバンパレス|アーバンシティ|アーバンヒルズ|パークハイム|パークヒルズ|ライオンズ|エスポア|フローレンス|リベール|ロアール|ゼファー|ラビデンス|オハナ|エクセレントシティ|アドリーム|ユニライフ|セレナハイム|ダイナシティ|ブライトタウン|ハイマート|カルティア|ペルル|ロフティ|グランドール|プレイズ|ネオステージ|ライオンズステーショ)$/;
type Mined = { prefix: string; company: string; n: number; total: number };
const mined: Mined[] = (() => {
  const R = JSON.parse(readFileSync(join(ROOT, "data/focus/research.json"), "utf8")).buildings as Record<string, { name: string | null; relations: { role: string; company: string }[] }>;
  const head = (s: string) => s.normalize("NFKC").match(/^([ァ-ヶー・]{4,12})/)?.[1]?.replace(/・$/, "");
  const by = new Map<string, Map<string, number>>();
  const total = new Map<string, number>();
  for (const b of Object.values(R)) {
    if (!b.name) continue;
    const devs = [...new Set(b.relations.filter((r) => r.role === "developer").map((r) => r.company))];
    if (devs.length !== 1) continue;
    const h = head(b.name);
    if (!h || h.length < 4) continue;
    total.set(h, (total.get(h) ?? 0) + 1);
    const m = by.get(h) ?? by.set(h, new Map()).get(h)!;
    m.set(devs[0], (m.get(devs[0]) ?? 0) + 1);
  }
  const out: Mined[] = [];
  for (const [prefix, m] of by) {
    const t = total.get(prefix)!;
    const [company, n] = [...m].sort((a, b) => b[1] - a[1])[0];
    if (t >= 8 && n / t >= 0.9 && !GENERIC.test(prefix)) out.push({ prefix, company, n, total: t });
  }
  return out.sort((a, b) => b.prefix.length - a.prefix.length); // 長い言葉から当てる（プラウドタワー > プラウド）
})();
const minedOf = (name: string) => mined.find((m) => name.normalize("NFKC").startsWith(m.prefix)) ?? null;

const fh = await open(file, "r");
const source: Source = { getKey: () => file, getBytes: async (o, l) => { const b = Buffer.alloc(l); await fh.read(b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + l) }; } };
const pm = new PMTiles(source);
const h = await pm.getHeader();
const Z = h.maxZoom, n = 2 ** Z;
const lon2x = (lon: number) => Math.floor(((lon + 180) / 360) * n);
const lat2y = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
const out = new Map<string, unknown>();
const byCo: Record<string, number> = {};
for (let x = lon2x(h.minLon); x <= lon2x(h.maxLon); x++)
  for (let y = lat2y(h.maxLat); y <= lat2y(h.minLat); y++) {
    const t = await pm.getZxy(Z, x, y);
    if (!t?.data) continue;
    let buf = Buffer.from(t.data);
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
    const L = new VectorTile(new Pbf(buf)).layers.building;
    if (!L) continue;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      const name = String(f.properties.name ?? "").trim();
      const cid = String(f.properties.cid ?? "");
      if (!name || !cid || out.has(cid) || (hints[cid] && !prevCids.has(cid))) continue;
      const g = f.toGeoJSON(x, y, Z).geometry as { type: string; coordinates: any };
      const ring: number[][] = g.type === "Polygon" ? g.coordinates[0] : g.type === "MultiPolygon" ? g.coordinates[0][0] : [];
      if (!ring.length) continue;
      // ブランド → 会社の表（data/curated/brands.json）。範囲の決まりがあるブランドは位置でも絞る（2026-12-06）
      const b = inferBrandCompany(name, ring[0][0], ring[0][1]);
      const m = b.company ? null : minedOf(name);
      if (!b.company && !m) continue;
      const company = (b.company || m!.company).split(/[（(／]/)[0].trim();
      const flag = b.company
        ? `建物名のブランド「${b.brand}」から推定（${b.company}・未確認）`
        : `建物名の頭の「${m!.prefix}」から推定（地図の分譲会社のデータで、名前が「${m!.prefix}」で始まる建物の${m!.n}/${m!.total}棟が${m!.company}・未確認）`;
      byCo[company] = (byCo[company] ?? 0) + 1;
      out.set(cid, {
        title: name,
        url: b.basisUrl || "",
        wikidata_item: null,
        lng: +(ring.reduce((s, p) => s + p[0], 0) / ring.length).toFixed(6),
        lat: +(ring.reduce((s, p) => s + p[1], 0) / ring.length).toFixed(6),
        located_by: "建物名",
        osm_cid: cid,
        osm_name: name,
        // 役割は表のとおり（分譲マンション・物流は開発、賃貸マンション・ホテル・商業施設は運営、会社名を冠したオフィスは所有）
        relations: [{ role: b.role || "developer", label: ({ developer: "開発・事業主", operator: "運営", owner: "所有" } as Record<string, string>)[b.role || "developer"], company, company_id: `name:${company}`, jv: null }],
        review_flags: [flag],
      });
    }
  }
writeFileSync(OUT_FILE, JSON.stringify({ generated_at: new Date().toISOString(), note: "建物名のブランドから推定した開発・事業主（scripts/tiles/brand-all.ts）。すべて未確認", buildings: [...out.values()] }, null, 1) + "\n");
console.log({ 建物: out.size, ...byCo });
