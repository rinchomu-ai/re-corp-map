/**
 * skyskysky.net（日本の超高層ビル）の取得結果（../re-corp-map-work/sky/*.json）を地図の建物に当てて pending に出す。
 *   npx tsx scripts/focus/sky-match.ts [<県_市>...]   → data/focus/pending/sky-all.json（引数なしは全ファイル）
 * 座標は地図の埋め込みの中心なので誤差がある。名前が近い建物（150m以内・名前類似0.6以上）→確認扱い。
 * 名前がなければ、点を含む名前のない建物で階数±1 → 「未確認（位置だけで対応）」。建設中・計画中の建物は「計画中」の注記。
 * 最後に当たり率（都市別・STAT 行）を出す。
 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { TileLocator, nameSimilarity } from "../lib/locate";
const ROOT = join(import.meta.dirname, "..", "..");
const W = join(ROOT, "..", "re-corp-map-work");
const only = process.argv.slice(2);
const files = readdirSync(join(W, "sky")).filter((f) => f.endsWith(".json") && (!only.length || only.includes(f.replace(".json", ""))));
const clean = (s: string) => s.normalize("NFKC").replace(/[(（][^)）]*[)）]?/g, "").replace(/株式会社|有限会社|合同会社|一般社団法人|社団法人|財団法人|\(株\)|\(有\)/g, "").replace(/\s+/g, "").trim();
const split = (v: string | null) => (v ?? "").split(/[、,/／]|(?<![ァ-ヶー])・|・(?![ァ-ヶー])/).map(clean).filter((c) => c.length >= 2 && !/^不明|^[-－?？]+$|^なし$|^未定|^非公表/.test(c));
(async () => {
  const tiles = await TileLocator.open(join(W, "out", "japan-buildings.pmtiles"));
  const res: Record<string, any> = {};
  for (const f of files) {
    const recs: Record<string, any> = JSON.parse(readFileSync(join(W, "sky", f), "utf8"));
    const s = { rec: 0, coords: 0, hit: 0, sure: 0, rel: 0 };
    for (const r of Object.values(recs)) {
      s.rec++;
      if (r.lat == null || !r.title) continue;
      s.coords++;
      const rel: any[] = [];
      const base = (how: string) => `${r.title}（${r.year ?? ""}${r.floors ? "・" + r.floors : ""}${r.plan ? "・建設中/計画中" : ""}）skyskysky.net。照合:${how}`;
      const near = (await tiles.near(r.lng, r.lat, 150)).filter((b: any) => b.d < 150);
      const titles = [r.title, ...r.title.split(/[（）()／]/)].map((x: string) => x.replace(/^\(仮称\)|^（仮称）/, "")).filter((x: string) => x.length >= 3);
      const nm = near.map((b: any) => ({ b, sim: b.name ? Math.max(...titles.map((t: string) => nameSimilarity(t, b.name))) : 0 })).filter((x: any) => x.sim >= 0.6).sort((a: any, b: any) => a.b.d - b.b.d)[0];
      const fl = Number(r.floors?.match(/地上(\d+)/)?.[1] ?? r.floors?.match(/(\d+)階/)?.[1]);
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
      res[hit.cid] = { name: hit.name ?? r.title, relations: [...(prev?.relations ?? []), ...rel], unknown: [], ...(y && !prev && !r.plan ? { completed_year: y } : {}) };
    }
    console.log(`STAT ${f.replace(".json", "")} 取得${s.rec} 座標${s.coords} 当たり${s.hit} 名前一致${s.sure} 関係${s.rel} 率${s.coords ? Math.round((100 * s.hit) / s.coords) : 0}%`);
  }
  writeFileSync(join(ROOT, "data", "focus", "pending", "sky-all.json"), JSON.stringify(res, null, 1) + "\n");
  await tiles.close();
})();
