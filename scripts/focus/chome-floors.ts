/**
 * 賃貸サイトのように所在地が丁目までしか分からない建物を、「丁目の中心から半径の中で、階数（高さ）が合う建物が1つだけ」のときに当てる（2026-12-17）
 *   npx tsx scripts/focus/chome-floors.ts <入力.json：[{name, addr（丁目まで）, floors, company, role, source_url, note}]> <出力.json>
 * - 階数は地図の元データの階数、なければ高さ ÷ 3.2m で比べる（同じ階数だけ）
 * - 地図の建物に別の名前があるものは候補にしない。候補が0か2つ以上なら保留（出力の -held.json）
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TileLocator, normName } from "../lib/locate";

const [inp, outp] = process.argv.slice(2);
const ROOT = join(import.meta.dirname, "..", "..");
const list = JSON.parse(readFileSync(inp, "utf8")) as { name: string; addr: string; floors: number; company: string; role: string; source_url: string; note: string }[];
const tiles = await TileLocator.open(join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles"));
const out: Record<string, any> = {};
const held: any[] = [];
for (const it of list) {
  const g = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(it.addr)}`).then((r) => r.json()).catch(() => null);
  await new Promise((r) => setTimeout(r, 300));
  const p = g?.[0]?.geometry?.coordinates as [number, number] | undefined;
  if (!p) { held.push({ ...it, why: "丁目の位置が見つからない" }); continue; }
  const near = await tiles.near(p[0], p[1], 450);
  const fl = (b: any) => b.levels ?? (b.height ? Math.round(b.height / 3.2) : null);
  const nm = normName(it.name);
  // 名前が合う建物があればそれ
  const named = near.filter((b) => b.name && (normName(b.name).includes(nm.slice(0, 6)) || nm.includes(normName(b.name).slice(0, 6))));
  const cands = named.length ? named : near.filter((b) => !b.name && fl(b) != null && fl(b) === it.floors);
  const uniq = [...new Map(cands.map((b) => [b.cid, b])).values()];
  if (uniq.length !== 1) { held.push({ ...it, why: `候補${uniq.length}棟`, cands: uniq.slice(0, 5).map((b) => [b.cid, b.name, fl(b), Math.round(b.d)]) }); continue; }
  const b = uniq[0];
  const e = (out[b.cid] ??= { name: b.name ?? it.name, relations: [], unknown: [] });
  e.relations.push({ role: it.role, company: it.company, source_url: it.source_url, note: `${it.note}。所在地「${it.addr}」・${it.floors}階建て。${named.length ? "近くの同じ名前の建物" : `丁目の中で階数が合う名前のない建物（${fl(b)}階相当）が1棟だけ`}なので対応・未確認` });
}
await tiles.close();
writeFileSync(outp, JSON.stringify(out, null, 1) + "\n");
writeFileSync(outp.replace(/\.json$/, "-held.json"), JSON.stringify(held, null, 1) + "\n");
console.log({ 入力: list.length, 当たり: Object.keys(out).length, 保留: held.length });
for (const h of held) console.log(" 保留", h.name, h.why, JSON.stringify(h.cands ?? ""));
