/**
 * bb-cities.mjs が集めた records.json（bb-building.net の東京以外の都市）を全国の建物の形に当てて pending に出す。
 *   npx tsx scripts/focus/bb-cities-match.ts   → data/focus/pending/bb-cities.json
 * 名前が近い建物（点から約90m以内）→ 確認扱い。名前がなければ、点を含む名前のない建物で階数が±1 → 「未確認（位置だけで対応）」。
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { TileLocator, nameSimilarity } from "../lib/locate";
const ROOT = join(import.meta.dirname, "..", "..");
const W = join(ROOT, "..", "re-corp-map-work");
const recs: Record<string, any> = JSON.parse(readFileSync(join(W, "bb-cities", "records.json"), "utf8"));
const clean = (s: string) => s.normalize("NFKC").replace(/[(（][^)）]*[)）]?/g, "").replace(/株式会社|有限会社|合同会社|一般社団法人|社団法人|財団法人|\(株\)|\(有\)/g, "").replace(/\s+/g, "").trim();
const split = (v: string | null) => (v ?? "").split(/[、,/／]|(?<![ァ-ヶー])・|・(?![ァ-ヶー])/).map(clean).filter((c) => c.length >= 2 && !/^不明|^[-－?？]+$|^なし$/.test(c));
(async () => {
  const tiles = await TileLocator.open(join(W, "out", "japan-buildings.pmtiles"));
  const res: Record<string, any> = {};
  const by: Record<string, { rec: number; hit: number; sure: number; rel: number }> = {};
  for (const r of Object.values(recs).filter((x: any) => ["yokohama","fukuoka","sapporo"].includes(x.city))) {
    const s = (by[r.city] ??= { rec: 0, hit: 0, sure: 0, rel: 0 });
    s.rec++;
    if (r.lat == null) continue;
    const rel: any[] = [];
    const base = (how: string) => `${r.title}（${r.year ?? ""}${r.floors ? "・" + r.floors : ""}）bb-building.net。照合:${how}`;
    const near = (await tiles.near(r.lng, r.lat, 150)).filter((b) => b.d < 150);
    const titles = [r.title, ...r.title.split(/[（）()]/)].filter((x: string) => x.length >= 3);
    const nm = near.map((b) => ({ b, sim: Math.max(...titles.map((t: string) => nameSimilarity(t, b.name))) })).filter((x) => x.sim >= 0.6).sort((a, b) => a.b.d - b.b.d)[0];
    const fl = Number(r.floors?.match(/(\d+)階/)?.[1]);
    let hit = nm?.b, how = nm ? `名前一致・${Math.round(nm.b.d)}m` : "";
    if (!hit) {
      const b0 = near.find((b) => b.d === 0 && !b.name && fl && b.levels && Math.abs(b.levels - fl) <= 1);
      if (b0) { hit = b0; how = "位置だけ（名前未照合・未確認）"; }
    }
    if (!hit) continue;
    const sure = !!nm;
    const pre = sure ? "" : "未確認（位置だけで対応）。";
    for (const [role, v, lab] of [["general_contractor", r.gc, "施工"], ["designer", r.designer, "設計"], ["developer", r.owner, "建築主"]] as const)
      for (const c of split(v)) rel.push({ role, company: c, source_url: r.url, note: `${pre}${lab} ${v}。${base(how)}` });
    if (!rel.length) continue;
    s.hit++; if (sure) s.sure++; s.rel += rel.length;
    const prev = res[hit.cid];
    const y = Number(r.year?.match(/(19|20)\d\d/)?.[0]);
    res[hit.cid] = { name: hit.name ?? r.title, relations: [...(prev?.relations ?? []), ...rel], unknown: [], ...(y && !prev ? { completed_year: y } : {}) };
  }
  writeFileSync(join(ROOT, "data", "focus", "pending", "yokohama-fukuoka-sapporo-bb-building.json"), JSON.stringify(res, null, 1) + "\n");
  console.table(by);
  console.log("建物", Object.keys(res).length, "関係", Object.values(res).reduce((a: number, e: any) => a + e.relations.length, 0));
  await tiles.close();
})();
