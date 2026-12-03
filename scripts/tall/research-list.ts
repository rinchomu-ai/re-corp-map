/**
 * 名前のない高い建物を調べるための一覧（高い順）を作る（2026-12-03 ユーザー指示「高い順に調べて」）
 *   npx tsx scripts/tall/research-list.ts [--min=100]
 * 先に scripts/tall/tall-audit.ts・tall-names.ts を流しておく
 * 1棟ごとに：高さ・中心の位置・住所（国土地理院の逆ジオコーダー）・近く（150m以内）の名前のある高い建物・PLATEAU の名前つきの建物
 * 出力: ../re-corp-map-work/tall/research-<min>.json と .tsv
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const WORK = join(ROOT, "..", "re-corp-map-work", "tall");
const MIN = Number(process.argv.find((a) => a.startsWith("--min="))?.slice(6) ?? 100);
type Tall = { h: number; lng: number; lat: number; ring: number[][]; osm_name: string; poi: string[]; research_name: string };
const tall = JSON.parse(readFileSync(join(WORK, "t23-tall.json"), "utf8")).rows as Record<string, Tall>;
const named = JSON.parse(readFileSync(join(ROOT, "data/ingest/osm/tall-names.json"), "utf8")).buildings as Record<string, unknown>;
const muni = JSON.parse(readFileSync(join(ROOT, "public/data/muni.json"), "utf8")) as Record<string, string>;
const pl: { name: string; lng: number; lat: number; h: number | null }[] = [];
const PN = join(WORK, "plateau-names.ndjson");
if (existsSync(PN))
  for (const l of readFileSync(PN, "utf8").split("\n")) {
    if (!l) continue;
    const r = JSON.parse(l);
    const g = r.rings[0] as number[][];
    pl.push({ name: r.name, h: r.h, lng: g.reduce((s, p) => s + p[0], 0) / g.length, lat: g.reduce((s, p) => s + p[1], 0) / g.length });
  }
const dist = (a: { lng: number; lat: number }, b: { lng: number; lat: number }) => Math.hypot((a.lng - b.lng) * 90800, (a.lat - b.lat) * 111000);
const nameOf = (t: Tall) => t.osm_name || t.research_name;

const todo = Object.entries(tall)
  .filter(([cid, t]) => t.h >= MIN && !nameOf(t) && !t.poi.length && !named[cid])
  .sort((a, b) => b[1].h - a[1].h);
const namedTall = Object.entries(tall).filter(([, t]) => nameOf(t));
const rows = [];
for (const [cid, t] of todo) {
  const near = namedTall
    .map(([c, x]) => ({ cid: c, name: nameOf(x), h: x.h, d: dist(t, x) }))
    .filter((x) => x.d < 150)
    .sort((a, b) => a.d - b.d)
    .slice(0, 3);
  const nearPl = pl.filter((p) => dist(t, p) < 150).sort((a, b) => dist(t, a) - dist(t, b)).slice(0, 2);
  let addr = "";
  try {
    const j: any = await (await fetch(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${t.lat.toFixed(6)}&lon=${t.lng.toFixed(6)}`)).json();
    addr = (muni[String(Number(j?.results?.muniCd))] ?? "") + (j?.results?.lv01Nm ?? "");
  } catch {
    /* 住所なし */
  }
  rows.push({ cid, h: t.h, lng: +t.lng.toFixed(6), lat: +t.lat.toFixed(6), addr, near: near.map((x) => `${x.name}（${Math.round(x.d)}m・${x.h}m）`), plateau: nearPl.map((p) => `${p.name}（${Math.round(dist(t, p))}m）`) });
  await new Promise((r) => setTimeout(r, 200));
}
writeFileSync(join(WORK, `research-${MIN}.json`), JSON.stringify(rows, null, 1));
writeFileSync(join(WORK, `research-${MIN}.tsv`), rows.map((r) => [r.cid, r.h, r.addr, `${r.lat},${r.lng}`, r.near.join(" / "), r.plateau.join(" / ")].join("\t")).join("\n") + "\n");
console.log({ 調べる建物: rows.length });
