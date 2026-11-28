/**
 * J-REIT の開示（office-reit.py parse の結果 %TEMP%/office-reit/parsed.json）を、全国の建物の形に当て直す
 *   npx tsx scripts/focus/reit-tiles.ts [出力=data/focus/pending/reit-tiles.json]
 *
 * - 取得のお知らせの所在地を座標にし（office-reit の geo.json を使い、なければ国土地理院の住所検索・1秒間隔・キャッシュ）、
 *   その点を含む建物（../re-corp-map-work/out/japan-buildings.pmtiles）に結び付ける
 * - 同じ投資法人が同じ物件を後で譲渡していれば、所有者にしない
 * - 物件名と建物名が合えば、所有者・施工者・設計者・建築主・PM会社を関係にする
 *   合わなければ（位置だけ）、所有者（投資法人）だけを「未確認（位置だけで対応）」として関係にする
 *   （複数物件のお知らせでは、施工者などの欄が別の物件のものと混ざることがあるため）
 * - 持分は note に出典のまま書く（100%に補正しない）。取得日を note に書く
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "..", "..");
const OUT = process.argv[2] ?? join(ROOT, "data/focus/pending/reit-tiles.json");
const WORK = join(process.env.TEMP ?? "/tmp", "office-reit");
const CACHE = join(process.env.TEMP ?? "/tmp", "condo-navi-cache");
mkdirSync(CACHE, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const norm = (s: string | null | undefined) => (s ?? "").normalize("NFKC").replace(/[\s・･\-ー－()（）]/g, "").replace(/ビルディング/g, "ビル").toLowerCase();
const strip = (s: string) => s.replace(/株式会社|有限会社|（株）|\(株\)/g, "").trim();
const propKey = (s: string) => norm(s.replace(/[（(][^）)]*[）)]/g, ""));

type Doc = { reit: string; url: string; kind: string; property: string; addr: string; share: string; acq_date: string; doc_date: string; designer: string; gc: string; client: string; pm: string };
const docs: Doc[] = JSON.parse(readFileSync(join(WORK, "parsed.json"), "utf8"));
const geo: Record<string, [number, number, string]> = existsSync(join(WORK, "geo.json")) ? JSON.parse(readFileSync(join(WORK, "geo.json"), "utf8")) : {};

// 後で譲渡した物件（投資法人＋物件名）
const sold = new Map<string, string>();
for (const d of docs) if (d.kind === "譲渡") sold.set(d.reit + "|" + propKey(d.property), d.doc_date || d.acq_date || "");

async function point(addr: string): Promise<[number, number] | null> {
  const a = addr.normalize("NFKC").replace(/\s+/g, "");
  const g = geo[a] ?? geo[a.replace(/号$/, "")] ?? geo[addr];
  if (g) return [g[0], g[1]];
  const q = a.replace(/\(.*$/, "").replace(/ほか.*$/, "").replace(/、.*$/, "");
  const u = `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`;
  const enc = encodeURIComponent(u);
  const f = join(CACHE, enc.length <= 180 ? enc : "h_" + createHash("sha1").update(u).digest("hex"));
  let t: string;
  if (existsSync(f)) t = readFileSync(f, "utf8");
  else {
    await sleep(1000);
    try {
      t = await (await fetch(u, { headers: { "User-Agent": "re-corp-map-research/0.1" }, signal: AbortSignal.timeout(15000) })).text();
      writeFileSync(f, t);
    } catch {
      return null;
    }
  }
  try {
    const c = JSON.parse(t || "[]")[0]?.geometry?.coordinates;
    return c ? [c[0], c[1]] : null;
  } catch {
    return null;
  }
}
const splitCos = (s: string) => (s ?? "").split(/[、,，]|共同企業体|JV/).map((x) => strip(x)).filter((x) => x.length >= 2 && !/^(未定|不明|-|－|該当なし)$/.test(x));

const tiles = await TileLocator.open(join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles"));
const out: Record<string, { name: string; relations: { role: string; company: string; source_url: string; note: string }[]; unknown: string[] }> = {};
let n = 0, noPt = 0, noBld = 0, byName = 0, byPos = 0, soldSkip = 0;
for (const d of docs) {
  if (d.kind !== "取得" || !d.addr) continue;
  n++;
  const pt = await point(d.addr);
  if (!pt) { noPt++; continue; }
  const t = await tiles.at(pt[0], pt[1], 0);
  if (!t?.exact || !t.cid) { noBld++; continue; }
  const pk = propKey(d.property);
  const same = !!t.name && pk.length >= 2 && (norm(t.name).includes(pk) || pk.includes(norm(t.name)));
  same ? byName++ : byPos++;
  const when = d.acq_date ? `取得日 ${d.acq_date}` : d.doc_date ? `開示 ${d.doc_date}` : "";
  const base = `物件名「${d.property}」。${d.reit}の開示（${when}）。`;
  const pos = same ? "" : "未確認（位置だけで対応・物件名と地図の建物名が合わない）。";
  const e = (out[t.cid] ??= { name: t.name ?? d.property, relations: [], unknown: [] });
  const add = (role: string, company: string, note: string) => {
    if (!e.relations.some((r) => r.role === role && r.company === company)) e.relations.push({ role, company, source_url: d.url, note: pos + base + note });
  };
  if (sold.has(d.reit + "|" + pk)) soldSkip++;
  else add("owner", d.reit, `所有者欄。${d.share ? `持分：${d.share}（出典のまま）。` : ""}取得時点の情報。`);
  if (same) {
    for (const c of splitCos(d.gc)) add("general_contractor", c, `施工者欄${/共同企業体|JV/.test(d.gc) ? "（JV）" : ""}。`);
    for (const c of splitCos(d.designer)) add("designer", c, "設計者欄。");
    for (const c of splitCos(d.client)) add("developer", c, "建築主欄。");
    for (const c of splitCos(d.pm)) add("property_manager", c, "PM会社欄（取得時点）。");
  }
  if (!e.relations.length) delete out[t.cid];
}
await tiles.close();
writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n");
console.error(`取得のお知らせ ${n}件 → 建物 ${Object.keys(out).length}棟（名前まで合う ${byName}・位置だけ ${byPos}）／座標なし ${noPt}・建物の形の外 ${noBld}・後で譲渡 ${soldSkip} → ${OUT}`);
