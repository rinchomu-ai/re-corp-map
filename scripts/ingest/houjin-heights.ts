/**
 * houjin-candidates.ts が書き出した建物の高さ・階数を、PLATEAU の配信ファイルから抜き出す（houjin-match.ts の材料）
 *   SHARD=0/4 npx tsx scripts/ingest/houjin-heights.ts  → ../re-corp-map-work/houjin-names/plat-<n>.json { cid: [高さm|0, 地上階|0] }
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const HN = join(import.meta.dirname, "../../../re-corp-map-work/houjin-names"), PUB = join(import.meta.dirname, "../../public/data/plateau");
const [SH, OF] = (process.env.SHARD ?? "0/1").split("/").map(Number);
const want = new Set<string>();
for (const f of readdirSync(HN).filter((f) => /^cand-\d+\.json$/.test(f)))
  for (const [, cs] of JSON.parse(readFileSync(join(HN, f), "utf8")) as [number, [string][]][]) for (const c of cs) want.add(c[0]);
const out: Record<string, [number, number]> = {};
readdirSync(PUB).filter((f) => f.endsWith(".json")).forEach((f, i) => {
  if (i % OF !== SH) return;
  const j = JSON.parse(readFileSync(join(PUB, f), "utf8")) as { heights?: Record<string, number>; floors?: Record<string, [number, number]> };
  for (const [cid, h] of Object.entries(j.heights ?? {})) if (want.has(cid)) (out[cid] ??= [0, 0])[0] = Number(h) || 0;
  for (const [cid, a] of Object.entries(j.floors ?? {})) if (want.has(cid)) (out[cid] ??= [0, 0])[1] = a?.[0] ?? 0;
});
writeFileSync(join(HN, `plat-${SH}.json`), JSON.stringify(out));
console.log({ 組: SH, 候補の建物: want.size, 高さか階数が分かる: Object.keys(out).length });
