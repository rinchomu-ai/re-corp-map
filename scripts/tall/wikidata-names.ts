/**
 * Wikidata から、東京23区の範囲にある建物（位置つき）の名前と、階数・完成年・所有者・設計者を取る（2026-12-03 ユーザー指示「高さ30m以上の東京の建物の名前と建物情報」）
 *   npx tsx scripts/tall/wikidata-names.ts
 * - 範囲を 0.04 度のマスに分けて SPARQL で聞く（1回の結果が大きくなりすぎないように）
 * - 建物＝「建造物（Q811979）」の下位の種類（P31/P279*）
 * 出力: ../re-corp-map-work/tall/wikidata.json  [{ qid, name, lng, lat, floors, year, owner, architect }]
 * 出典: Wikidata（CC0）
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const WORK = join(ROOT, "..", "re-corp-map-work", "tall");
mkdirSync(WORK, { recursive: true });
const UA = process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1";
const STEP = 0.08;
const BOX = [139.56, 35.52, 139.92, 35.82];

type Row = { qid: string; name: string; lng: number; lat: number; floors: number | null; year: string | null; owner: string | null; architect: string | null };
const rows = new Map<string, Row>();
const q = (w: number, s: number, e: number, n: number) => `
SELECT ?item ?label ?coord ?floors ?year ?ownerLabel ?archLabel WHERE {
  SERVICE wikibase:box { ?item wdt:P625 ?coord. bd:serviceParam wikibase:cornerSouthWest "Point(${w} ${s})"^^geo:wktLiteral. bd:serviceParam wikibase:cornerNorthEast "Point(${e} ${n})"^^geo:wktLiteral. }
  ?item wdt:P31/wdt:P279* wd:Q811979.
  ?item rdfs:label ?label. FILTER(LANG(?label) = "ja")
  OPTIONAL { ?item wdt:P1101 ?floors. }
  OPTIONAL { ?item wdt:P571|wdt:P1619 ?year. }
  OPTIONAL { ?item wdt:P127 ?owner. ?owner rdfs:label ?ownerLabel. FILTER(LANG(?ownerLabel) = "ja") }
  OPTIONAL { ?item wdt:P84 ?arch. ?arch rdfs:label ?archLabel. FILTER(LANG(?archLabel) = "ja") }
}`;

const ONLY_TYPES = process.argv.includes("--types-only");
if (ONLY_TYPES) for (const r of JSON.parse(readFileSync(join(WORK, "wikidata.json"), "utf8")) as Row[]) rows.set(r.qid, r);
for (let w = BOX[0]; !ONLY_TYPES && w < BOX[2] - 1e-9; w += STEP)
  for (let s = BOX[1]; s < BOX[3] - 1e-9; s += STEP) {
    const query = q(+w.toFixed(3), +s.toFixed(3), +(w + STEP).toFixed(3), +(s + STEP).toFixed(3));
    let json: any = null;
    for (let t = 0; t < 4 && !json; t++) {
      try {
        const r = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`, { headers: { "User-Agent": UA, Accept: "application/sparql-results+json" } });
        if (r.ok) json = await r.json();
        else await new Promise((res) => setTimeout(res, 5000 * (t + 1)));
      } catch {
        await new Promise((res) => setTimeout(res, 5000 * (t + 1)));
      }
    }
    if (!json) {
      console.log(`× ${w.toFixed(2)},${s.toFixed(2)}`);
      continue;
    }
    for (const b of json.results.bindings) {
      const qid = b.item.value.split("/").pop();
      const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.coord.value);
      if (!m) continue;
      const row = rows.get(qid) ?? { qid, name: b.label.value, lng: +m[1], lat: +m[2], floors: null, year: null, owner: null, architect: null };
      row.floors ??= b.floors ? Number(b.floors.value) : null;
      row.year ??= b.year ? b.year.value.slice(0, 4) : null;
      row.owner ??= b.ownerLabel?.value ?? null;
      row.architect ??= b.archLabel?.value ?? null;
      rows.set(qid, row);
    }
    console.log(`${w.toFixed(2)},${s.toFixed(2)}: 累計 ${rows.size}`);
    await new Promise((res) => setTimeout(res, 1500));
  }
// 種類（P31）も取る。名前に使うのは建物そのものの種類（超高層ビル・オフィスビル・マンション・ホテル・病院など）だけ（scripts/tall/tall-names.ts）
const types = new Map<string, string[]>();
for (const r of rows.values()) if ((r as Row & { types?: string[] }).types?.length) types.set(r.qid, (r as Row & { types: string[] }).types);
const ids = [...rows.keys()].filter((q) => !types.has(q));
for (let i = 0; i < ids.length; i += 50) {
  for (let t = 0; t < 5; t++) {
    const r = await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&props=claims&format=json&ids=${ids.slice(i, i + 50).join("|")}`, { headers: { "User-Agent": UA } }).catch(() => null);
    const j: any = r?.ok ? await r.json().catch(() => null) : null;
    if (j?.entities) {
      for (const [q, e] of Object.entries<any>(j.entities)) types.set(q, (e.claims?.P31 ?? []).map((c: any) => c.mainsnak?.datavalue?.value?.id).filter(Boolean));
      break;
    }
    await new Promise((res) => setTimeout(res, 5000 * (t + 1)));
  }
  await new Promise((res) => setTimeout(res, 1000));
}
writeFileSync(join(WORK, "wikidata.json"), JSON.stringify([...rows.values()].map((r) => ({ ...r, types: types.get(r.qid) ?? [] }))));
console.log({ 建物: rows.size });
