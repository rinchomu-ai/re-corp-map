/**
 * 東京都 市街地再開発事業ページ（saikai-tokyo-fetch.mjs で取得済み）→ 施行者・所在地 → 座標 → 高さ50m以上の建物
 *   npx tsx scripts/focus/saikai-tokyo-match.ts
 * 出力：../re-corp-map-work/saikai/tokyo-parsed.json（事業ごとの解析結果と当たった建物。集計用）
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { TileLocator } from "../lib/locate.ts";

const dir = new URL("../../../re-corp-map-work/saikai/tokyo/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const work = dir + "../";
const cacheFile = work + "geocode-saikai.json";
const cache: Record<string, [number, number] | null> = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : {};
let last = 0;
async function geo(q: string): Promise<[number, number] | null> {
  if (q in cache) return cache[q];
  const w = last + 1200 - Date.now();
  if (w > 0) await new Promise((r) => setTimeout(r, w));
  last = Date.now();
  const res = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`, { headers: { "User-Agent": "re-corp-map-ingest/0.1" } });
  const j = (await res.json()) as { geometry: { coordinates: [number, number] } }[];
  cache[q] = j[0]?.geometry.coordinates ?? null;
  writeFileSync(cacheFile, JSON.stringify(cache));
  return cache[q];
}
const text = (h: string) => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").normalize("NFKC");

const tl = await TileLocator.open(new URL("../../../re-corp-map-work/out/japan-buildings.pmtiles", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const out: any[] = [];
for (const f of readdirSync(dir).filter((x) => x.endsWith(".html") && x !== "_index.html")) {
  const slug = f.replace(".html", "");
  const h = readFileSync(dir + f, "utf8");
  const title = (h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "").replace(/<[^>]+>/g, "").normalize("NFKC").trim();
  const t = text(h.slice(h.indexOf("更新日")));
  const sekosha = t.match(/施行者\s+(.+?)\s+所在地/)?.[1]?.trim() ?? null;
  const addr = t.match(/所在地\s+(.+?)\s+面積/)?.[1]?.trim() ?? null;
  const area = t.match(/面積\s+(約?[\d.,]+\s*ha)/)?.[1] ?? null;
  const kouji = t.match(/建築工事完了\s*([^ ]+(?: ?\(予定\))?)/)?.[1] ?? null;
  const firstAddr = addr?.split(/[、，,及び]/)[0].replace(/の一部|一部|ほか.*$/, "") ?? null;
  let pt: [number, number] | null = null;
  if (firstAddr) pt = await geo(firstAddr);
  let tall: any[] = [];
  if (pt) {
    const r = 330; // z14 で約200m（地区の広がり）
    tall = (await tl.near(pt[0], pt[1], r)).filter((b) => (b.height ?? 0) >= 50 || (b.levels ?? 0) >= 15).map((b) => ({ cid: b.cid, name: b.name, height: b.height, levels: b.levels, d: Math.round(b.d * 0.6) }));
  }
  out.push({ slug, title, sekosha, addr, area, kouji, pt, tall });
}
writeFileSync(work + "tokyo-parsed.json", JSON.stringify(out, null, 1));
await tl.close();
const withTall = out.filter((o) => o.tall.length);
console.log({ 事業数: out.length, 施行者取得: out.filter((o) => o.sekosha).length, 座標化: out.filter((o) => o.pt).length, 高層に当たった事業: withTall.length, 当たった棟: new Set(out.flatMap((o) => o.tall.map((b: any) => b.cid))).size });
