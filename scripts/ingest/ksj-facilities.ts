/**
 * 国土数値情報の「鉄道（駅）N02」と「郵便局 P30」を、地図の建物に結び付けて運営会社の関係にする。
 *   npx tsx scripts/ingest/ksj-facilities.ts [作業フォルダ=../re-corp-map-work/ksj]
 *   → data/focus/pending/ksj-facilities.json（merge-research.mjs に渡す形）
 * 2026-12-06 ユーザー指示「1000単位で増えそうなスクリプト、裏で流せるやつ」。
 *
 * - 駅（N02-23、2023年・約1万）：駅の線（ホームの位置）の中点から約100m以内で、名前が「<駅名>駅」を含む建物 → 運営会社（N02_004）
 *   名前で確かめられたものだけにする（駅前の別のビルに付けないため）
 * - 郵便局（P30-13、2013年・約2.4万）：点を含む建物（なければ約10m以内で、名前に「郵便局」を含む建物）→ 日本郵便
 *   簡易郵便局は個人などへの委託なので除く。2013年の資料なので、移転・廃止したものがあり得る（未確認）
 * - 出典は国土交通省 国土数値情報（国土情報利用約款・出典を明記）
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "..", "..");
const W = process.argv[2] ?? join(ROOT, "../re-corp-map-work/ksj");
const tiles = await TileLocator.open(join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles"));
const N = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");

type Rel = { role: "operator"; company: string; source_url: string; note: string };
const add: Record<string, { name: string; relations: Rel[] }> = {};
const push = (cid: string, name: string, r: Rel) => {
  const e = (add[cid] ??= { name, relations: [] });
  if (!e.relations.some((x) => x.company === r.company)) e.relations.push(r);
};

// 1. 駅
const N02 = "https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2023.html";
const st = JSON.parse(readFileSync(join(W, "n02/UTF-8/N02-23_Station.geojson"), "utf8")) as { features: { properties: Record<string, string>; geometry: { coordinates: [number, number][] } }[] };
let sHit = 0;
const seen = new Set<string>();
for (const f of st.features) {
  const p = f.properties, name = p.N02_005, co = p.N02_004, line = p.N02_003;
  const cs = f.geometry.coordinates;
  const [lng, lat] = cs[Math.floor(cs.length / 2)];
  const k = `${name}|${co}|${lng.toFixed(3)},${lat.toFixed(3)}`;
  if (seen.has(k)) continue;
  seen.add(k);
  const want = N(name).replace(/駅$/, "");
  const b = (await tiles.near(lng, lat, 170)).find((x) => x.name && N(x.name).includes(want + "駅"));
  if (!b) continue;
  sHit++;
  push(b.cid, b.name!, { role: "operator", company: co, source_url: N02, note: `国土数値情報（鉄道・2023年）の駅「${name}」（${co} ${line}）。地図の建物とは位置と駅名で対応・未確認` });
}
console.log("駅", st.features.length, "→ 建物", sHit);

// 2. 郵便局
const P30 = "https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-P30.html";
const xml = readFileSync(join(W, "p30/P30-13/P30-13.xml"), "utf8");
const pts = new Map<string, [number, number]>();
for (const m of xml.matchAll(/<gml:Point gml:id="(n\d+)">\s*<gml:pos>([\d.]+) ([\d.]+)<\/gml:pos>/g)) pts.set(m[1], [Number(m[3]), Number(m[2])]);
let pAll = 0, pHit = 0;
for (const m of xml.matchAll(/<ksj:PostOffice gml:id="[^"]+">([\s\S]*?)<\/ksj:PostOffice>/g)) {
  const body = m[1];
  const name = /<ksj:name>([^<]+)<\/ksj:name>/.exec(body)?.[1]?.trim() ?? "";
  if (!name || /簡易郵便局/.test(name)) continue;
  const ref = /xlink:href="#(n\d+)"/.exec(body)?.[1];
  const pt = ref ? pts.get(ref) : undefined;
  if (!pt) continue;
  pAll++;
  const t = await tiles.at(pt[0], pt[1], 0);
  let b: { cid: string; name: string | null } | null = t?.exact && t.cid ? t : null;
  if (!b) b = (await tiles.near(pt[0], pt[1], 17)).find((x) => x.name && /郵便局/.test(x.name)) ?? null;
  // 点を含む建物でも、別の名前（郵便局を含まない名前）の大きなビルなら、郵便局はテナント。建物の運営者ではないので付けない
  if (!b || (b.name && !/郵便局|郵便|ゆうちょ|JP/.test(b.name))) continue;
  pHit++;
  push(b.cid, b.name ?? name, { role: "operator", company: "日本郵便", source_url: P30, note: `国土数値情報（郵便局・2013年）の「${name}」。地図の建物とは位置で対応・未確認（移転・廃止の可能性あり）` });
}
await tiles.close();
console.log("郵便局", pAll, "→ 建物", pHit);
writeFileSync(join(ROOT, "data/focus/pending/ksj-facilities.json"), JSON.stringify(add, null, 1) + "\n");
console.log("建物", Object.keys(add).length);
