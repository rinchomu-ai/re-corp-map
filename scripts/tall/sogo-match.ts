/**
 * 東京都の総合設計許可一覧（796件・住所・高さ・階数入り）と、東京23区の名前のない高い建物（30m以上）を、位置と高さで自動で突き合わせる（2026-12-06）
 *   npx tsx scripts/tall/sogo-match.ts [--dry]
 * - 一覧の住所を国土地理院の住所検索で位置にする（結果は ../re-corp-map-work/tall/sogo-geo.json にためる）
 * - 位置から 70m 以内で、高さの差が 3m 以内（高い建物は 5% 以内）の名前のない建物が1つだけなら、その名前を付ける
 * - 一覧の名前は許可を受けたときの名前（今は名前が変わっていることがある）ので、確度は medium（片方だけ一致と同じ「未確認」の扱い）
 * 出力: data/curated/tall-research-names.json に足す（すでに名前がある建物は触らない）。続けて tall-names.ts → apply-names.ts
 * 入力: ../re-corp-map-work/tall/tokyo-sogo-sekkei.json（東京都 都市整備局の総合設計許可一覧から作った表）・t23-tall.json（tall-audit.ts）
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const WORK = join(ROOT, "..", "re-corp-map-work", "tall");
const DRY = process.argv.includes("--dry");
type Sogo = { no: string; year: string; name: string; addr: string; use: string; h: string; fl: string };
type Tall = { h: number; lng: number; lat: number; osm_name: string; poi: string[]; research_name: string };
const sogo = JSON.parse(readFileSync(join(WORK, "tokyo-sogo-sekkei.json"), "utf8")) as Sogo[];
const tall = JSON.parse(readFileSync(join(WORK, "t23-tall.json"), "utf8")).rows as Record<string, Tall>;
const curFile = join(ROOT, "data/curated/tall-research-names.json");
const cur = JSON.parse(readFileSync(curFile, "utf8")) as { buildings: Record<string, { name: string; confidence: string; basis: string; sources: string[] }> };
const named = JSON.parse(readFileSync(join(ROOT, "data/ingest/osm/tall-names.json"), "utf8")).buildings as Record<string, unknown>;

// 住所 → 位置（ためておく）
const geoFile = join(WORK, "sogo-geo.json");
const geo: Record<string, [number, number] | null> = existsSync(geoFile) ? JSON.parse(readFileSync(geoFile, "utf8")) : {};
const KU = /^(千代田|中央|港|新宿|文京|台東|墨田|江東|品川|目黒|大田|世田谷|渋谷|中野|杉並|豊島|北|荒川|板橋|練馬|足立|葛飾|江戸川)区/;
let asked = 0;
for (const s of sogo) {
  if (!KU.test(s.addr) || s.addr in geo) continue;
  const q = `東京都${s.addr}`;
  try {
    const j = (await (await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`)).json()) as { geometry: { coordinates: [number, number] }; properties: { title: string } }[];
    geo[s.addr] = j[0]?.geometry.coordinates ?? null;
  } catch {
    geo[s.addr] = null;
  }
  if (++asked % 50 === 0) writeFileSync(geoFile, JSON.stringify(geo));
  await new Promise((r) => setTimeout(r, 200));
}
writeFileSync(geoFile, JSON.stringify(geo));

// 名前のない高い建物（地図の名前・中の施設・調べた名前・自動で付けた名前のどれもない）
const G = 0.002;
const grid = new Map<string, [string, Tall][]>();
for (const [cid, t] of Object.entries(tall)) {
  if (t.osm_name || t.research_name || t.poi.length || named[cid] || cur.buildings[cid]) continue;
  const k = `${Math.floor(t.lng / G)},${Math.floor(t.lat / G)}`;
  (grid.get(k) ?? grid.set(k, []).get(k)!).push([cid, t]);
}
const dist = (lng: number, lat: number, t: Tall) => Math.hypot((lng - t.lng) * 90800, (lat - t.lat) * 111000);
const SHOWA = (y: string) => (/^\d+$/.test(y) ? (Number(y) >= 30 ? `昭和${y}年度` : `平成${y}年度`) : y);
let added = 0;
const used = new Set<string>();
const log: string[] = [];
for (const s of sogo) {
  const p = geo[s.addr];
  const h = Number(s.h);
  // 「〜計画」は計画中の仮の名前なので使わない
  if (!p || !(h >= 30) || /計画$|立替/.test(s.name)) continue;
  const near: [string, Tall, number][] = [];
  for (let dx = -2; dx <= 2; dx++)
    for (let dy = -2; dy <= 2; dy++)
      for (const [cid, t] of grid.get(`${Math.floor(p[0] / G) + dx},${Math.floor(p[1] / G) + dy}`) ?? []) {
        const d = dist(p[0], p[1], t);
        if (d <= 70 && Math.abs(t.h - h) <= Math.max(3, h * 0.05)) near.push([cid, t, d]);
      }
  // 同じ建物の別のパーツ（同じ高さ）は全部同じ名前にする。高さの違う候補が混じるときは使わない
  const hs = new Set(near.map(([, t]) => t.h));
  if (!near.length || hs.size > 1) continue;
  for (const [cid, t, d] of near) {
    if (used.has(cid)) continue;
    used.add(cid);
    cur.buildings[cid] = {
      name: s.name.normalize("NFKC").replace(/㈱/g, "株式会社"),
      confidence: "medium",
      basis: `東京都の総合設計許可（${SHOWA(s.year)}・${s.addr}・高さ${s.h}m・${s.fl}階）と位置（${Math.round(d)}m）・高さ（${t.h}m）が一致。名前は許可を受けたときのもの（今は変わっていることがある）`,
      sources: ["https://www.toshiseibi.metro.tokyo.lg.jp/kenchiku/kijun/sogo_sekkei"],
    };
    added++;
    log.push(`${cid}\t${t.h}\t${s.name}\t${s.addr}\t${s.h}`);
  }
}
writeFileSync(join(WORK, "sogo-match.tsv"), log.join("\n") + "\n");
if (!DRY) writeFileSync(curFile, JSON.stringify(cur, null, 1) + "\n");
console.log({ 一覧: sogo.length, 位置にできた: Object.values(geo).filter(Boolean).length, 名前を付けた建物: added, 試しだけ: DRY });
