/**
 * 日本語版ウィキペディアの建物記事（{{建築物}} 情報欄）から、施工・開発・所有・運営管理の会社を取得する
 *   npx tsx scripts/ingest/jawiki-buildings.ts [--limit=N]
 *
 * 1. {{建築物}} を使う記事を全件列挙
 * 2. 50件ずつ本文（wikitext）・座標・Wikidata ID を取得（1.5秒間隔、429 は待って再試行）
 * 3. 情報欄の「施工」「デベロッパー／事業主体」「所有者」「管理運営」から会社名を取り出す
 * 4. 記事の座標（なければ所在地の住所検索）→ 全国タイルの建物。記事名と建物名の近さも記録
 *
 * ウィキペディア本文は保存せず、会社名などの事実だけを取り出す。結果はすべて未検証の候補。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { companiesFromField, FIELD_ROLE, infoboxFields } from "../lib/infobox";
import { Geocoder, nameSimilarity, normName, TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "..", "..");
const OUT = join(ROOT, "data/ingest/jawiki");
const UA = `${process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1"} (low-volume infobox read)`;
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const limit = Number(process.argv.find((a) => a.startsWith("--limit="))?.split("=")[1] ?? 0);

async function api(params: string) {
  for (let attempt = 1; attempt <= 6; attempt++) {
    const res = await fetch(`https://ja.wikipedia.org/w/api.php?format=json&formatversion=2&${params}`, { headers: { "User-Agent": UA, "Api-User-Agent": "re-corp-map/0.1" } });
    if (res.ok) return res.json();
    const wait = Number(res.headers.get("retry-after")) || attempt * 20;
    console.error(`jawiki HTTP ${res.status}、${wait}秒待って再試行`);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
  throw new Error("jawiki API failed");
}

async function listArticles(): Promise<string[]> {
  const titles: string[] = [];
  let cont = "";
  do {
    const j = await api(`action=query&list=embeddedin&eititle=${encodeURIComponent("Template:建築物")}&einamespace=0&eilimit=500${cont}`);
    titles.push(...j.query.embeddedin.map((x: { title: string }) => x.title));
    cont = j.continue?.eicontinue ? `&eicontinue=${encodeURIComponent(j.continue.eicontinue)}` : "";
    await new Promise((r) => setTimeout(r, 1000));
  } while (cont && (!limit || titles.length < limit));
  return limit ? titles.slice(0, limit) : titles;
}

/** 既知の会社名 → Wikidata ID（フィルターで同じ会社としてまとめるため） */
function companyIds(): Map<string, string> {
  const m = new Map<string, string>();
  const f = join(ROOT, "data/ingest/hints-full.json");
  if (!existsSync(f)) return m;
  const h = JSON.parse(readFileSync(f, "utf8")) as { buildings: Record<string, { items: { company: string; company_wikidata: string; source?: string }[] }> };
  for (const b of Object.values(h.buildings))
    for (const i of b.items) if (/^Q\d+$/.test(i.company_wikidata)) m.set(normName(i.company), i.company_wikidata);
  return m;
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const titles = await listArticles();
  console.error(`建物記事 ${titles.length}件`);
  const ids = companyIds();
  const geo = new Geocoder(join(ROOT, "data/ingest/geocode-cache.json"));
  const tiles = existsSync(TILES) ? await TileLocator.open(TILES) : null;
  const out: unknown[] = [];
  let withCompanies = 0;

  for (let i = 0; i < titles.length; i += 50) {
    const j = await api(
      `action=query&prop=revisions|coordinates|pageprops&rvprop=content&rvslots=main&ppprop=wikibase_item&colimit=max&redirects=1&titles=${encodeURIComponent(titles.slice(i, i + 50).join("|"))}`,
    );
    for (const p of j.query.pages as { title: string; revisions?: { slots: { main: { content: string } } }[]; coordinates?: { lat: number; lon: number }[]; pageprops?: { wikibase_item?: string } }[]) {
      const text = p.revisions?.[0]?.slots.main.content;
      if (!text) continue;
      const fields = infoboxFields(text);
      const rels: { role: string; label: string; company: string; company_id: string; jv: string | null }[] = [];
      for (const [k, v] of fields) {
        const fr = FIELD_ROLE.find((f) => f.re.test(k));
        if (!fr) continue;
        for (const c of companiesFromField(v)) {
          const q = ids.get(normName(c.name));
          if (rels.some((r) => r.role === fr.role && r.company === c.name)) continue;
          rels.push({ role: fr.role, label: fr.label, company: c.name, company_id: q ?? `jw:${c.name}`, jv: c.jv });
        }
      }
      if (!rels.length) continue;
      withCompanies++;
      // 位置：記事の座標 → なければ所在地
      let pt: [number, number] | null = p.coordinates?.[0] ? [p.coordinates[0].lon, p.coordinates[0].lat] : null;
      let how = pt ? "記事の座標" : "";
      if (!pt && fields.get("所在地")) {
        const addr = fields.get("所在地")!.replace(/〒?\d{3}-?\d{4}/, "").replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/<[^>]+>|\{\{[^}]*\}\}/g, "");
        pt = await geo.locate(addr);
        how = pt ? "所在地の住所検索" : "";
      }
      const b = pt && tiles ? await tiles.at(pt[0], pt[1]) : null;
      const label = p.title.replace(/\s*\(.*\)$/, "");
      const sim = b ? Math.max(nameSimilarity(label, b.name), nameSimilarity(fields.get("ビルディング名称")?.split("<")[0] ?? null, b.name)) : 0;
      const flags: string[] = [];
      if (!pt) flags.push("記事から位置を特定できず");
      else if (!b) flags.push("位置に地図の建物がない");
      else {
        if (!b.exact) flags.push("位置が建物の外（近くの建物に対応付け）");
        if (b.wikidata && p.pageprops?.wikibase_item && b.wikidata === p.pageprops.wikibase_item) flags.push("地図の建物のWikidataタグと一致");
        else if (b.name && sim < 0.5) flags.push(`建物名が一致しない（地図：${b.name}）`);
        else if (!b.name) flags.push("地図の建物に名前がなく、名前で照合できない");
      }
      out.push({
        title: p.title,
        url: `https://ja.wikipedia.org/wiki/${encodeURIComponent(p.title)}`,
        wikidata_item: p.pageprops?.wikibase_item ?? null,
        lng: pt?.[0] ?? null,
        lat: pt?.[1] ?? null,
        located_by: how,
        osm_cid: b?.cid ?? null,
        osm_name: b?.name ?? null,
        name_similarity: Math.round(sim * 100) / 100,
        relations: rels,
        review_flags: flags,
      });
    }
    if ((i / 50) % 20 === 0) console.error(`  ${Math.min(i + 50, titles.length)}/${titles.length}（企業の記載あり ${withCompanies}）`);
    await new Promise((r) => setTimeout(r, 1500));
  }
  geo.save();
  await tiles?.close();
  const rows = out as { osm_cid: string | null; review_flags: string[]; relations: unknown[] }[];
  const good = rows.filter((r) => r.osm_cid && !r.review_flags.some((f) => /一致しない|建物の外|特定できず|建物がない/.test(f)));
  writeFileSync(
    join(OUT, "building-relations.json"),
    JSON.stringify({ fetched_at: new Date().toISOString(), source: "日本語版ウィキペディア {{建築物}} 情報欄（CC BY-SA 4.0 の記事から事実情報のみ抽出）", buildings: out }) + "\n",
  );
  console.log({
    articles: titles.length,
    with_companies: withCompanies,
    relations: rows.reduce((s, r) => s + r.relations.length, 0),
    matched_building: rows.filter((r) => r.osm_cid).length,
    matched_confident: good.length,
  });
}

if (process.argv[1]?.endsWith("jawiki-buildings.ts")) main();
