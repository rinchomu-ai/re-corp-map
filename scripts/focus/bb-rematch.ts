/**
 * bb-region の再照合（取得し直さない）。bb-region-match.ts の条件で外れた記録だけ、緩めた条件で当て直し
 * 増えた分だけを data/focus/pending/bb-<地域>-plus.json に出す（merge-research.mjs で合流）。
 *   npx tsx scripts/focus/bb-rematch.ts [地域slug...]   （引数なし＝全地域）
 * 追加条件（すべて「未確認」扱い）：
 *  A 点が名前なしの建物1つだけに入り、その建物の階数・高さが未登録 → 位置だけ（階数不明）
 *  B 点が別名の建物に入り、階数が一致（±1）で5階以上 → 名称違い（改称・所有者名の可能性）
 *  C 点が建物外で、40m以内の名前なし建物のうち階数が合うものが1つだけ → 近傍（座標ずれ）
 *  D 別名（「/」「／」区切り・括弧）も名前照合に使う。名前一致は半径150→250m（類似0.8以上）
 * 1つの建物に複数の記録が当たる曖昧なもの、旧条件で当たった建物は追加しない。
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { TileLocator, nameSimilarity } from "../lib/locate";
const ROOT = join(import.meta.dirname, "..", "..");
const W = join(ROOT, "..", "re-corp-map-work");
const clean = (s: string) => s.normalize("NFKC").replace(/[(（][^)）]*[)）]?/g, "").replace(/株式会社|有限会社|合同会社|一般社団法人|社団法人|財団法人|\(株\)|\(有\)/g, "").replace(/\s+/g, "").trim();
const split = (v: string | null) => (v ?? "").split(/[、,/／]|(?<![ァ-ヶー])・|・(?![ァ-ヶー])/).map(clean).filter((c) => c.length >= 2 && !/^不明|^[-－?？]+$|^なし$/.test(c));
const regs = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync(join(W, "bb-regions")).map((f) => f.replace(/\.json$/, ""));
(async () => {
  const tiles = await TileLocator.open(join(W, "out", "japan-buildings.pmtiles"));
  const rows: any[] = [];
  for (const g of regs) {
    const recs = Object.values(JSON.parse(readFileSync(join(W, "bb-regions", g + ".json"), "utf8"))) as any[];
    const oldF = join(ROOT, "data", "focus", "pending", `bb-${g}.json`);
    const oldCids = new Set(existsSync(oldF) ? Object.keys(JSON.parse(readFileSync(oldF, "utf8"))) : []);
    const cand: { cid: string; name: string | null; r: any; how: string }[] = [];
    let coords = 0;
    for (const r of recs) {
      if (r.lat == null) continue;
      coords++;
      const near = await tiles.near(r.lng, r.lat, 250);
      const titles = [r.title, ...r.title.split(/[（）()/／]/)].map((x: string) => x.trim()).filter((x: string) => x.length >= 3);
      const sim = (b: any) => Math.max(0, ...titles.map((t: string) => nameSimilarity(t, b.name)));
      const fl = Number(r.floors?.match(/(\d+)階/)?.[1]);
      const lvOK = (b: any) => fl && b.levels && Math.abs(b.levels - fl) <= 1;
      // 旧条件で当たるものは対象外
      if (near.some((b: any) => b.d < 150 && sim(b) >= 0.6)) continue;
      if (near.some((b: any) => b.d === 0 && !b.name && lvOK(b))) continue;
      let pick: any = null, how = "";
      const wide = near.filter((b: any) => b.d >= 150 && sim(b) >= 0.8).sort((a: any, b: any) => a.d - b.d)[0];
      const inside = near.filter((b: any) => b.d === 0);
      const inUn = inside.filter((b: any) => !b.name);
      if (wide) { pick = wide; how = `名前一致・${Math.round(wide.d)}m（広め）`; }
      else if (inUn.length === 1 && !inUn[0].levels && !inUn[0].height) { pick = inUn[0]; how = "位置だけ（階数不明）"; }
      else if (inside.length === 1 && inside[0].name && fl >= 5 && lvOK(inside[0])) { pick = inside[0]; how = `名称違い（地図上は「${inside[0].name}」・階数一致）`; }
      else if (!inside.length) {
        const c = near.filter((b: any) => b.d <= 40 && !b.name && lvOK(b));
        if (c.length === 1) { pick = c[0]; how = `近傍${Math.round(c[0].d)}m（座標ずれ・階数一致）`; }
      }
      if (pick && !oldCids.has(pick.cid)) cand.push({ cid: pick.cid, name: pick.name, r, how });
    }
    const cnt = new Map<string, number>();
    for (const c of cand) cnt.set(c.cid, (cnt.get(c.cid) ?? 0) + 1);
    const res: Record<string, any> = {};
    let rel = 0;
    for (const { cid, name, r, how } of cand) {
      if (cnt.get(cid)! > 1) continue;
      const rl: any[] = [];
      const note = `未確認（${how}）。`;
      for (const [role, v, lab] of [["general_contractor", r.gc, "施工"], ["designer", r.designer, "設計"], ["developer", r.owner, "建築主"]] as const)
        for (const c of split(v)) rl.push({ role, company: c, source_url: r.url, note: `${note}${lab} ${v}。${r.title}（${r.year ?? ""}${r.floors ? "・" + r.floors : ""}）bb-building.net。照合:${how}` });
      if (!rl.length) continue;
      const y = Number(r.year?.match(/(19|20)\d\d/)?.[0]);
      res[cid] = { name: name ?? r.title, relations: rl, unknown: [], ...(y ? { completed_year: y } : {}) };
      rel += rl.length;
    }
    const n = Object.keys(res).length;
    if (n) writeFileSync(join(ROOT, "data", "focus", "pending", `bb-${g}-plus.json`), JSON.stringify(res, null, 1) + "\n");
    rows.push({ g, coords, 旧当たり: oldCids.size, 追加棟: n, 追加関係: rel, 旧率: coords ? Math.round((100 * oldCids.size) / coords) : 0, 新率: coords ? Math.round((100 * (oldCids.size + n)) / coords) : 0 });
  }
  console.table(rows);
  const s = (k: string) => rows.reduce((a, r) => a + r[k], 0);
  console.log("合計 座標", s("coords"), "旧当たり", s("旧当たり"), "追加棟", s("追加棟"), "追加関係", s("追加関係"));
  await tiles.close();
})();
