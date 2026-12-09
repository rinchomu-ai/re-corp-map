/**
 * bb-region-fetch.mjs が集めた地域ごとの records（../re-corp-map-work/bb-regions/<地域>.json）を全国の建物の形に当てて pending に出す。
 *   npx tsx scripts/focus/bb-region-match.ts <地域slug>   → data/focus/pending/bb-<地域slug>.json
 * 名前が近い建物（点から約150m以内・名前類似0.6以上）→ 確認扱い。名前がなければ、点を含む名前のない建物で階数が±1 → 「未確認（位置だけで対応）」。
 * 最後に当たり率（当たった棟 ÷ 座標つき件数）を1行で出す（STAT 行）。
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { TileLocator, nameSimilarity } from "../lib/locate";
const ROOT = join(import.meta.dirname, "..", "..");
const W = join(ROOT, "..", "re-corp-map-work");
const region = process.argv[2];
if (!region) throw new Error("地域slugを引数に（例：chiba-chiba）");
const recFile = join(W, "bb-regions", region + ".json");
if (!existsSync(recFile)) throw new Error("records がない: " + recFile);
const recs: Record<string, any> = JSON.parse(readFileSync(recFile, "utf8"));
const clean = (s: string) => s.normalize("NFKC").replace(/[(（][^)）]*[)）]?/g, "").replace(/株式会社|有限会社|合同会社|一般社団法人|社団法人|財団法人|\(株\)|\(有\)/g, "").replace(/\s+/g, "").trim();
const split = (v: string | null) => (v ?? "").split(/[、,/／]|(?<![ァ-ヶー])・|・(?![ァ-ヶー])/).map(clean).filter((c) => c.length >= 2 && !/^不明|^[-－?？]+$|^なし$/.test(c));
(async () => {
  const tiles = await TileLocator.open(join(W, "out", "japan-buildings.pmtiles"));
  const res: Record<string, any> = {};
  const s = { rec: 0, coords: 0, hit: 0, sure: 0, rel: 0 };
  for (const r of Object.values(recs)) {
    s.rec++;
    if (r.lat == null) continue;
    s.coords++;
    const rel: any[] = [];
    const base = (how: string) => `${r.title}（${r.year ?? ""}${r.floors ? "・" + r.floors : ""}）bb-building.net。照合:${how}`;
    const near = (await tiles.near(r.lng, r.lat, 150)).filter((b: any) => b.d < 150);
    const titles = [r.title, ...r.title.split(/[（）()]/)].filter((x: string) => x.length >= 3);
    const nm = near.map((b: any) => ({ b, sim: Math.max(...titles.map((t: string) => nameSimilarity(t, b.name))) })).filter((x: any) => x.sim >= 0.6).sort((a: any, b: any) => a.b.d - b.b.d)[0];
    const fl = Number(r.floors?.match(/(\d+)階/)?.[1]);
    let hit = nm?.b, how = nm ? `名前一致・${Math.round(nm.b.d)}m` : "";
    if (!hit) {
      const b0 = near.find((b: any) => b.d === 0 && !b.name && fl && b.levels && Math.abs(b.levels - fl) <= 1);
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
  writeFileSync(join(ROOT, "data", "focus", "pending", `bb-${region}.json`), JSON.stringify(res, null, 1) + "\n");
  const rate = s.coords ? Math.round((100 * s.hit) / s.coords) : 0;
  console.log(`STAT ${region} 取得${s.rec} 座標${s.coords} 当たり${s.hit} 名前一致${s.sure} 関係${s.rel} 率${rate}%`);
  await tiles.close();
})();
