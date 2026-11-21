/**
 * Wikidata から日本の施設（博物館・図書館・学校・病院・体育館・ホール・庁舎など）の運営者（P137）・所有者（P127）・施工（P193）を
 * 施設の種類ごとに一括で問い合わせ、座標で地図の建物に結び付ける
 *   npx tsx scripts/public-facilities/wikidata-facilities.ts
 * 出力: data/public-facilities/wikidata-facilities.json（publish.ts が jawiki と同じ形で読む。出典表示は「Wikidata」）
 *
 * - 既存の wikidata-japan.ts は「建築物」に限り、地図には OSM の wikidata タグで特定できたものだけを出している。
 *   ここでは施設として登録された項目も対象にし、座標＋建物名の近さで照合する（名前が大きく違うものは除外）
 * - 個人（Q5）は除く。問い合わせは逐次・間隔あり（query.wikidata.org の利用条件に従い User-Agent を付ける）
 * - Wikidata は CC0。結果はすべて未確認
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { nameSimilarity, TileLocator } from "../lib/locate";
import { parsePoint, qid, sparql } from "../lib/wikidata";

const ROOT = join(import.meta.dirname, "../..");
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
// 施設の種類（Wikidata の分類）
const CLASSES: Record<string, string> = {
  Q33506: "博物館", Q207694: "美術館", Q7075: "図書館", Q3914: "学校", Q9842: "小学校", Q149566: "中学校", Q9826: "高等学校",
  Q3918: "大学", Q16917: "病院", Q1076486: "スポーツ施設", Q1154710: "体育館", Q483110: "スタジアム", Q641226: "アリーナ",
  Q1060829: "コンサートホール", Q24354: "劇場", Q153562: "舞台芸術センター", Q1378975: "コンベンションセンター",
  Q543654: "市庁舎・役場", Q16831714: "庁舎", Q43501: "動物園", Q2281788: "水族館", Q837662: "公民館・コミュニティセンター",
  Q1329623: "文化センター", Q1007870: "美術館（アートギャラリー）", Q2087181: "歴史博物館",
};
const ROLE: Record<string, { role: string; label: string }> = {
  P137: { role: "operator", label: "運営者" },
  P127: { role: "owner", label: "所有者" },
  P193: { role: "general_contractor", label: "施工者" },
};

function query(cls: string, pid: string) {
  return `
SELECT ?item ?itemLabel ?coord ?val ?valLabel WHERE {
  ?item wdt:P31 wd:${cls} ; wdt:P17 wd:Q17 ; wdt:P625 ?coord ; wdt:${pid} ?val .
  FILTER(isIRI(?val))
  FILTER NOT EXISTS { ?val wdt:P31 wd:Q5 . }
  FILTER NOT EXISTS { ?item wdt:P576 [] . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "ja,en". }
}`;
}

async function main() {
  const items = new Map<string, { label: string; kind: string; pt: [number, number]; rels: { role: string; label: string; company: string; company_id: string; jv: null }[] }>();
  for (const [cls, kind] of Object.entries(CLASSES)) {
    for (const pid of Object.keys(ROLE)) {
      let rows: Awaited<ReturnType<typeof sparql>> = [];
      try {
        rows = await sparql(query(cls, pid));
      } catch (e) {
        console.error(`${kind} ${ROLE[pid].label}: 問い合わせ失敗のため飛ばす（${(e as Error).message}）`);
        continue;
      }
      for (const r of rows) {
        const q = qid(r.item?.value);
        const pt = parsePoint(r.coord?.value);
        const company = r.valLabel?.value ?? "";
        if (!q || !pt || !company || /^Q\d+$/.test(company)) continue;
        const it = items.get(q) ?? items.set(q, { label: r.itemLabel?.value ?? q, kind, pt, rels: [] }).get(q)!;
        const vq = qid(r.val?.value);
        if (!it.rels.some((x) => x.role === ROLE[pid].role && x.company_id === vq)) it.rels.push({ ...ROLE[pid], company, company_id: vq, jv: null });
      }
      console.error(`${kind} ${ROLE[pid].label}: ${rows.length}行（累計 ${items.size}項目）`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  const tiles = await TileLocator.open(TILES);
  const out: unknown[] = [];
  const st = { items: items.size, building: 0, name_mismatch: 0, no_building: 0 };
  for (const [q, it] of items) {
    if (/^Q\d+$/.test(it.label)) continue;
    const b = await tiles.at(it.pt[0], it.pt[1]);
    const flags = [`Wikidata の施設項目（${it.kind}）から自動取得（未確認）`];
    if (!b) {
      flags.push("位置に地図の建物がない");
      st.no_building++;
    } else {
      const sim = nameSimilarity(it.label, b.name);
      if (!b.exact) flags.push("位置が建物の外（近くの建物に対応付け）");
      if (b.name && sim < 0.4) {
        flags.push(`建物名が一致しない（地図：${b.name}）`);
        st.name_mismatch++;
      } else if (b.exact) st.building++;
    }
    out.push({
      title: it.label,
      url: `https://www.wikidata.org/wiki/${q}`,
      wikidata_item: q,
      lng: it.pt[0],
      lat: it.pt[1],
      osm_cid: b?.cid ?? null,
      relations: it.rels,
      review_flags: flags,
      source: "wikidata",
    });
  }
  await tiles.close();
  writeFileSync(
    join(ROOT, "data/public-facilities/wikidata-facilities.json"),
    JSON.stringify({ fetched_at: new Date().toISOString(), license: "CC0 1.0 (Wikidata)", buildings: out }, null, 1),
  );
  console.log(st);
}

await main();
