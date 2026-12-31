/**
 * 医院・歯科・薬局の座標（医療情報ネット）が建物の中に落ちたもの → その建物の「入居」（2027-01-01）
 *   npx tsx scripts/focus/med-points.ts [--write]   入力 ../re-corp-map-work/opendata/medgeo.json
 * 答え合わせ：住所に書かれたビル名と、座標が入った建物の名前（地図）が同じか
 */
import { readFileSync, writeFileSync } from "node:fs";
import { TileLocator } from "../lib/locate";
const D = "../re-corp-map-work/", N = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s・･.,\-‐－―ー'’&()]/g, "").replace(/ヶ/g, "ケ");
type P = { name: string; org: string; lng: number; lat: number; kind: string; addr: string };
const items = JSON.parse(readFileSync(D + "opendata/medgeo.json", "utf8")) as P[];
const T = (x: P) => Math.floor(((x.lng + 180) / 360) * 16384) * 1e5 + Math.floor(x.lat * 80);
items.sort((a, b) => T(a) - T(b));
const [pi, pn] = (process.env.PART ?? "1/1").split("/").map(Number); const part = items.slice(Math.floor((items.length * (pi - 1)) / pn), Math.floor((items.length * pi) / pn));
const bld = (a: string) => { const s = a.normalize("NFKC").replace(/\s/g, " "); const m = s.match(/\d+(?:[-‐－―ー]\d+)*(?:番地?\d*|号)? ?([^\d ][^ ]*?(?:ビル|ビルディング|プラザ|タワー|マンション|ハイツ|センター|モール|会館|スクエア|レジデンス|コート|ハイム|メゾン)[^\d ]{0,6})/); return m ? N(m[1].replace(/(?:本館|別館|\d+[FＦ階].*)$/, "")) : null; };
const tiles = await TileLocator.open(D + "out/japan-buildings.pmtiles");
const h = JSON.parse(readFileSync("public/data/hints/index.json", "utf8")).buildings;
const out: Record<string, any> = {}; let inn = 0, big = 0; const chk: Record<string, [number, number]> = {}, bad: string[] = [];
for (const x of part) {
  const t: any = await tiles.at(x.lng, x.lat, 0); if (!t?.exact || !t.cid) continue; inn++;
  const m2 = t.levels ?? 0, b = bld(x.addr), size = m2 === 0 ? "階数不明" : m2 < 3 ? "1-2階" : m2 < 6 ? "3-5階" : "6階-";
  if (b && b.length >= 4 && t.name && N(t.name).length >= 4) { const q = N(t.name), ok = q.includes(b) || b.includes(q) || q.slice(0, 4) === b.slice(0, 4); const c = (chk[size] ??= [0, 0]); c[1]++; if (ok) c[0]++; else if (bad.length < 400) bad.push(`${b}≠${t.name}(${size})`); if (!ok) continue; }
  big++;
  const e = (out[t.cid] ??= { name: t.name ?? null, lng: x.lng, lat: x.lat, lv: m2, ok: 0, items: [] }); e.items.push([x.name, x.org, x.kind, b]); 
}
await tiles.close();
console.log({ 全: items.length, 建物の中: inn, 使う: big, 建物: Object.keys(out).length, 会社情報のない建物: Object.keys(out).filter((c) => !h[c]).length }); console.log("答え合わせ", chk); console.log(bad.filter((_, i) => i % 14 === 0).join(" / "));
writeFileSync(D + `opendata/med-points${pi}.json`, JSON.stringify(out));
