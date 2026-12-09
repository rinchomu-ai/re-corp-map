/**
 * eマンションコミュニティの物件概要（emansion-fetch.mjs の threads.jsonl）を、全国の建物の形に当てて merge-research 用 JSON にする
 *   npx tsx scripts/focus/emansion-match.ts <threads.jsonl> <出力.json>
 * 決まりは condo-tiles.ts と同じ：住所の点を含む建物／名前が合えば確か／名前のない建物は階数が合うものだけ「未確認（位置だけ）」
 * 住所は地番が多い。番地まで当たらない（丁目・町止まり）ものは使わない。1棟に別名の物件が2件以上なら使わない。
 * 役割：売主・事業主→developer（販売代理だけの行は使わない）、施工会社→general_contractor（共同企業体・複数社は使わない）、管理会社→property_manager
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { TileLocator } from "../lib/locate";

const [inFile, outFile] = process.argv.slice(2);
const ROOT = join(import.meta.dirname, "..", "..");
const norm = (s: string | null | undefined) => (s ?? "").normalize("NFKC").replace(/[\s・･\-ー－]/g, "").toLowerCase();
const cacheF = join(inFile, "..", "geocode-cache.json");
const cache: Record<string, any> = existsSync(cacheF) ? JSON.parse(readFileSync(cacheF, "utf8")) : {};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function geocode(q: string) {
  if (q in cache) return cache[q];
  await sleep(150);
  try {
    const j = await (await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`, { headers: { "User-Agent": "re-corp-map-research/0.1" }, signal: AbortSignal.timeout(10000) })).json();
    const g = j[0];
    return (cache[q] = g ? { pt: g.geometry.coordinates, title: (g.properties.title ?? "").normalize("NFKC") } : null);
  } catch { return null; }
}
const cleanAddr = (a: string) => a.normalize("NFKC").split(/（|\(|、|及び/)[0].replace(/他.*$/, "").replace(/番地?(\d+)?/, (_m, d) => (d ? "-" + d : "")).replace(/(\d)丁目(\d)/, "$1-$2").replace(/-+$/, "");
const clean = (c: string) => c.replace(/^\[[^\]]*\]/, "").replace(/株式会社|有限会社/g, "").replace(/\s+.*$/, "").trim();
const bad = (c: string) => !c || /共同企業体|JV|・|、|\/|,|など|等|他/.test(c);

const tiles = await TileLocator.open(join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles"));
const rows = readFileSync(inFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const stat = { 総数: rows.length, 会社あり: 0, 住所あり: 0, 番地まで: 0, 建物内: 0, 採用: 0 };
type Hit = { cid: string; tname: string | null; tlev: number | null; r: any; name: string; byName: boolean };
const hits: Hit[] = [];
for (const r of rows) {
  if (!(r.seller || r.gc || r.manager)) continue;
  stat.会社あり++;
  const name = r.title.replace(/^【[^】]*】/, "").replace(/(ってどうですか|はどうですか|について|口コミ|｜).*$/, "").replace(/\s*Part\d+.*$/i, "").trim();
  const addr = cleanAddr(r.addr);
  if (!addr || !/\d/.test(addr)) continue;
  stat.住所あり++;
  const g = await geocode(addr);
  if (!g || !/\d/.test(g.title.replace(/^.*(丁目|町|村|区|市)/, ""))) continue;
  stat.番地まで++;
  const t = await tiles.at(g.pt[0], g.pt[1], 0);
  if (!t?.exact || !t.cid) continue;
  stat.建物内++;
  const byName = !!t.name && norm(t.name).length >= 2 && (norm(t.name) === norm(name) || norm(name).includes(norm(t.name)) || norm(t.name).includes(norm(name)));
  if (t.name && !byName) continue;
  const fl = Number(r.floors) || 0;
  const tlev = t.levels ?? null;
  if (!byName && (!fl || (tlev && Math.abs(tlev - fl) > 1))) continue;
  hits.push({ cid: t.cid, tname: t.name ?? null, tlev, r, name, byName });
}
writeFileSync(cacheF, JSON.stringify(cache));
const byCid = new Map<string, Hit[]>();
for (const h of hits) (byCid.get(h.cid) ?? byCid.set(h.cid, []).get(h.cid)!).push(h);
const out: Record<string, any> = {};
for (const [cid, hs] of byCid) {
  const names = new Set(hs.map((h) => norm(h.name).replace(/part\d+|\d+号棟$|[a-z]棟$|東棟|西棟|南棟|北棟/g, "")));
  if (names.size > 1 && !hs.every((h) => h.byName)) continue;
  const e = (out[cid] ??= { name: hs[0].tname ?? hs[0].name, relations: [], unknown: [] });
  for (const h of hs) {
    const url = `https://www.e-mansion.co.jp/bbs/thread/${h.r.id}/`;
    const pos = h.byName ? "" : `未確認（位置だけで対応：住所の点を含む建物${h.tlev ? `・地図の階数${h.tlev}` : "・地図の階数なし"}）。`;
    const head = `${pos}eマンションコミュニティ「${h.name}」${h.r.floors ? h.r.floors + "階・" : ""}${h.r.addr.slice(0, 40)}。`;
    const add = (role: string, raw: string, note: string) => {
      const company = clean(raw);
      if (bad(raw.replace(/^\[[^\]]*\]/, "").replace(/株式会社|有限会社/g, "").replace(/\s.*$/, "")) || !company) return;
      if (e.relations.some((x: any) => x.role === role && x.company === company)) return;
      e.relations.push({ role, company, source_url: url, note: head + note });
    };
    if (h.r.seller && !/^\[販売代理\]/.test(h.r.seller)) add("developer", h.r.seller, "売主（物件概要。分譲時の記載）");
    if (h.r.gc) add("general_contractor", h.r.gc, "施工会社。出典はこの1件のみ");
    if (h.r.manager) add("property_manager", h.r.manager, "管理会社（物件概要）");
  }
  if (!e.relations.length) delete out[cid];
}
writeFileSync(outFile, JSON.stringify(out, null, 1) + "\n");
stat.採用 = Object.keys(out).length;
console.error(JSON.stringify(stat), "関係", Object.values(out).reduce((a: number, b: any) => a + b.relations.length, 0));
await tiles.close();
