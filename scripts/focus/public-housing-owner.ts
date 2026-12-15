/**
 * 建物名に「都営・道営・府営・県営・区営・市営・町営・村営」が入る建物に、運営者として自治体を入れる（推定・未確認）
 *   npx tsx scripts/focus/public-housing-owner.ts [--offline]
 * 自治体は、名前に入っていればそれ（「那覇市営…」→那覇市）、都営は東京都、
 * 入っていなければ座標から国土地理院の逆ジオコーダで引く（結果は data/ingest/name-inferred/public-housing-geo.json に保存し再利用）
 * 出力: data/ingest/name-inferred/public-housing.json（publish.ts が読む。自治体の色＝gov になる）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expandHintsIndex, type HintsIndexFile } from "../../src/domain/hints";
import { buildingCompanyColor } from "../../src/domain/companyColors";

const ROOT = join(import.meta.dirname, "..", "..");
const OUT = join(ROOT, "data/ingest/name-inferred/public-housing.json");
const GEO = join(ROOT, "data/ingest/name-inferred/public-housing-geo.json");

export const OPERATED = /(?<!市)(都|道|府|県|区|市|町|村)営(?!業)/;
const muniAll: Record<string, string> = JSON.parse(readFileSync(join(ROOT, "public/data/muni.json"), "utf8"));
/** 実在する自治体名（「那覇市」「新宿区」「沖縄県」など）。名前の先頭がこれに当たるときだけ名前の自治体を使う */
const REAL = new Set<string>();
for (const full of Object.values(muniAll)) {
  const pref = full.match(/^(北海道|東京都|京都府|大阪府|.{2,3}?県)/)?.[1];
  if (!pref) continue;
  REAL.add(pref);
  const rest = full.slice(pref.length);
  for (const x of [rest, rest.match(/^(.+?市)/)?.[1], rest.match(/^(?:.+?郡)?(.+?[町村])/)?.[1]]) if (x) REAL.add(x);
}

/** 建物名から運営する自治体名（「那覇市」「沖縄県」の形）を決める。分からなければ { muni: null, kind } で座標が要る */
export function muniFromName(name: string): { muni: string | null; kind: string } | null {
  const n = name.normalize("NFKC").replace(/\s/g, "");
  const m = n.match(OPERATED);
  // 発電所、工事名（「〇〇住宅建設工事」「県営住宅建設(…)」。建物ではなく発注の名前で、運営者ではない）は対象にしない
  if (!m || /発電所|(?:新築|改築|改修|建設|解体)?工事$|建設\(/.test(n)) return null;
  const head = n.slice(0, m.index! + 1); // 「那覇市」「沖縄県」「都」…（営の前まで）
  if (m[1] === "都") return { muni: "東京都", kind: "都" };
  // 名前の先頭が自治体名か（「那覇市営」→那覇市。1文字だけ「市営」は自治体名なし）
  const pre = head.match(/^(?:旧)?([^\s都道府県市区町村]{1,6}?(?:市|区|町|村|県|府|道))$/);
  const pref = head.match(/^(北海道|東京都|京都府|大阪府|[^\s]{2,3}県)$/);
  if (pref && REAL.has(pref[1])) return { muni: pref[1], kind: m[1] };
  if (pre && REAL.has(pre[1])) return { muni: pre[1], kind: m[1] };
  // 「県営上之屋」「沖縄県営奥武山」など、営の前が県・府・道だけ／先頭に自治体名がない
  const embedded = n.match(/^(.*?)((?:北海道|東京都|京都府|大阪府|[^\s都道府県市区町村]{2,3}県)|[^\s都道府県市区町村]{1,6}[市区町村])営/);
  if (embedded && !embedded[1] && REAL.has(embedded[2])) return { muni: embedded[2], kind: m[1] };
  return { muni: null, kind: m[1] };
}

type Geo = Record<string, string | null>;
const muni = muniAll;

/** 市区町村名（「沖縄県那覇市」）から、運営者として使う形にする。kind に応じて県・市・区などを選ぶ */
export function muniByKind(full: string, kind: string): string | null {
  const pref = full.match(/^(北海道|東京都|京都府|大阪府|.{2,3}?県)/)?.[1];
  if (!pref) return null;
  const rest = full.slice(pref.length);
  if (kind === "県" || kind === "府" || kind === "道" || kind === "都") return pref;
  // 政令市の区は「大阪市北区」→ 市営なら大阪市、区営なら区そのもの（東京23区は「新宿区」）
  const city = rest.match(/^(.+?市)/)?.[1];
  if (kind === "市") return city ?? null;
  if (kind === "区") return rest.match(/^(?:.+?市)?(.+?区)$/)?.[1] ?? null;
  return rest.match(/^(?:.+?郡)?(.+?[町村])/)?.[1] ?? null;
}

async function geo(lng: number, lat: number): Promise<string | null> {
  const r = await fetch(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}`);
  if (!r.ok) return null;
  const cd = ((await r.json()) as { results?: { muniCd?: string } }).results?.muniCd;
  return cd ? (muni[String(Number(cd))] ?? null) : null;
}

async function main() {
  const offline = process.argv.includes("--offline");
  const file = expandHintsIndex(JSON.parse(readFileSync(join(ROOT, "public/data/hints/index.json"), "utf8")) as HintsIndexFile);
  const cache: Geo = existsSync(GEO) ? JSON.parse(readFileSync(GEO, "utf8")) : {};
  const out: unknown[] = [];
  let todo = 0;
  for (const [cid, b] of Object.entries(file.buildings)) {
    const name = b.building_label;
    const hit = name ? muniFromName(name) : null;
    if (!hit || /^Q\d+$/.test(name)) continue;
    // すでに自治体の色（gov）が付いているものは触らない
    if (buildingCompanyColor(b)?.major?.key === "gov") continue;
    let m = hit.muni;
    if (!m && b.lng != null && b.lat != null) {
      const k = `${b.lng.toFixed(5)},${b.lat.toFixed(5)}`;
      if (!(k in cache) && !offline) {
        cache[k] = await geo(b.lng, b.lat);
        await new Promise((r) => setTimeout(r, 150));
      }
      const full = cache[k];
      m = full ? muniByKind(full, hit.kind) : null;
    }
    if (!m) { todo++; continue; }
    out.push({
      title: name, url: "", wikidata_item: null, lng: b.lng, lat: b.lat, located_by: "建物名",
      osm_cid: cid, osm_name: name,
      relations: [{ role: "operator", label: "運営者", company: m, company_id: `name:${m}`, jv: null }],
      review_flags: [`建物名の「${hit.kind}営」から推定（${hit.muni ? "名前の自治体" : "座標から国土地理院の逆ジオコーダで自治体を引いた"}・未確認）`],
    });
  }
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(GEO, JSON.stringify(cache) + "\n");
  writeFileSync(OUT, JSON.stringify({ generated_at: new Date().toISOString(), note: "「〇営」建物の自治体（scripts/focus/public-housing-owner.ts）。すべて未確認", buildings: out }, null, 1) + "\n");
  console.log({ 出力: out.length, 決まらず: todo });
  for (const x of (out as { title: string; relations: { company: string }[] }[]).slice(0, 60)) console.log(`${x.title} → ${x.relations[0].company}`);
}

if (process.argv[1]?.endsWith("public-housing-owner.ts")) main();
