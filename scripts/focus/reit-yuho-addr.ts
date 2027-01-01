/**
 * 投資法人の有価証券報告書の物件（cards.json）を、所在地の位置から地図の建物に当てる（2027-01-01）
 *   npx tsx scripts/focus/reit-yuho-addr.ts prep   … 物件を1つずつにまとめ、住居番号の入力 opendata/reit-addr-in.json を作る
 *   （opendata で PART=i/3 node abr-geo.mjs reit-addr-in.json reit-addr-g{i}.json）
 *   npx tsx scripts/focus/reit-yuho-addr.ts        … edinet/place.json（投資法人|物件名 → 建物）
 * 手順は docs/効率的な調べ方.md 2.36。公式一覧で建物が分かっている物件で、当たり具合を確かめる
 */
import { readFileSync, writeFileSync } from "node:fs";
import { Geocoder, TileLocator, normalizeAddress } from "../lib/locate";
const W = "../re-corp-map-work/", D = W + "edinet/", J = (f: string) => JSON.parse(readFileSync(f, "utf8"));
type Card = { id: string; corp: string; date: string; page: number; name: string; addr: string; jk: number; fl: number | null; gfa: number | null };
const clean = (s: string) => s.replace(/^[<>■:]+|[<>]+$/g, "").replace(/\(注\d*\)/g, "");
const day = (d: string) => +d.replace(/年|月/g, "/").replace(/日/, "").split("/").map((x) => x.padStart(2, "0")).join("");
const m = new Map<string, Card>();
for (const c of (J(D + "cards.json") as Card[]).map((c) => ({ ...c, name: clean(c.name), addr: c.addr.replace(/^[:：]/, "").replace(/\(.*?\)/g, "") }))) { if (c.corp === "?" || c.name.length < 3 || /発電所|^資産の|株式会社/.test(c.name) || !/\d/.test(c.addr)) continue; const k = `${c.corp}|${c.name}`, e = m.get(k); if (!e || day(c.date) > day(e.date)) m.set(k, c); }
if (process.argv[2] === "prep") { writeFileSync(W + "opendata/reit-addr-in.json", JSON.stringify([...m.values()].map((c) => ({ pref: "", addr: c.addr })))); console.log("物件", m.size); process.exit(0); }
const geo = Object.assign({}, ...[1, 2, 3].map((i) => J(`${W}opendata/reit-addr-g${i}.json`))) as Record<string, [string, number, number][]>;
const gk = (a: string) => a.normalize("NFKC").replace(/\s+/g, "").split(/[、,]/)[0].slice(0, 60);
const cached = J("data/ingest/geocode-cache.json") as Record<string, unknown>; const gsi = new Geocoder("data/ingest/geocode-cache.json"), tiles = await TileLocator.open(W + "out/japan-buildings.pmtiles");
const nk = (s: string) => s.normalize("NFKC").replace(/[\s・･\-‐－—–.,'’]/g, "").toLowerCase(), known = new Map<string, Set<string>>();
for (const f of ["reit-official", "reit-located"]) for (const c of J(`data/ingest/portfolio/${f}.json`).candidates) if (f === "reit-official" && c.osm_cid) { const k = nk(c.property_name); (known.get(k) ?? known.set(k, new Set()).get(k)!).add(c.osm_cid); }
// 番地検索は1秒1件なので、公式一覧で建物が決まっている物件は問い合わせない（位置なしで書き出し、所有者の集計には残す）
const done = new Set<string>(); for (const f of ["reit-official", "reit-located"]) for (const c of J(`data/ingest/portfolio/${f}.json`).candidates) if (c.osm_cid) done.add(nk(c.property_name));
const out: Record<string, object> = {}, st: Record<string, number> = {}, inc = (k: string) => (st[k] = (st[k] ?? 0) + 1), ng: string[] = []; let n = 0; const t0 = Date.now();
for (const [k, c] of m) {
  let ll = geo[gk(c.addr)]?.[0]?.slice(1) as [number, number] | undefined, by = "住居番号"; if (!ll && done.has(nk(c.name)) && !(normalizeAddress(c.addr) in cached)) { inc("問い合わせ不要"); out[k] = { ...c, by: "公式一覧", lv: "", cid: null }; continue; } if (!ll) { const g = await gsi.locate(c.addr); if (++n % 50 === 0) gsi.save(); if (g) { ll = g; by = "番地検索"; } } if (!ll) { inc("位置なし"); out[k] = { ...c, by: "位置なし", lv: "", cid: null }; continue; }
  // 棟の決め方：①同じ名前が1棟 ②階数（2割まで）と広さ（延床÷階数の0.85〜1.9倍）が合う、いちばん近い棟。別の名前・違う階数の棟は外す
  const near = (await tiles.near(ll[0], ll[1], 130)).filter((b) => !/garage|roof|shed|carport|hut/.test(b.building ?? "")), nm = near.filter((b) => b.name && nk(b.name) === nk(c.name));
  const fit = (b: (typeof near)[0]) => { const f = b.levels ?? (b.height ? b.height / 3.4 : null); if (!f || !c.fl) return 0; return Math.abs(f - c.fl) <= (b.levels ? Math.max(1, c.fl * 0.12) : Math.max(1.5, c.fl * 0.25)) ? 1 : -1; };
  const good = c.fl && c.gfa ? near.filter((b) => { const r = b.area / (c.gfa! / c.fl!); return b.d <= 80 && !(b.name && nk(b.name) !== nk(c.name)) && fit(b) >= 0 && r >= 0.85 && r <= 1.9; }) : [];
  let b: (typeof near)[0] | undefined, lv = "決まらない"; if (nm.length === 1) { b = nm[0]; lv = "名前も一致"; } else if (good[0]) { const g = good[0], m0 = g.d / 2, first = near[0] === g, only = good.filter((x) => x.d <= g.d + 24).length, f1 = fit(g) === 1;
    if (by === "住居番号" ? (f1 && ((only === 1 && (first ? m0 <= 20 : m0 <= 12)) || (only === 2 && first && m0 <= 12))) || (!f1 && only === 1 && (first ? m0 <= 20 : m0 <= 5)) : only === 1 && first && m0 <= 1) { b = g; lv = f1 ? "階数と広さが合う" : "広さが合う"; } }
  inc(`${by}・${lv}`); const d = b ? b.d / 2 : 99;
  const ok = known.get(nk(c.name)); if (ok && b) { inc(`検証 ${by}・${lv}・${ok.has(b.cid) ? "正" : "誤"}`); if (!ok.has(b.cid) && ng.length < 15) ng.push(`${c.name} ${c.addr} ${lv} ${b.name ?? ""}`); }
  out[k] = { ...c, by, lv, d, cid: b?.cid ?? null, bname: b?.name ?? null, lng: ll[0], lat: ll[1], levels: b?.levels ?? null, height: b?.height ?? null };
  if (n && n % 200 === 0) console.log(n, Math.round((Date.now() - t0) / 1000), "秒");
}
gsi.save(); await tiles.close(); writeFileSync(D + "place.json", JSON.stringify(out)); console.log(st); console.log(ng.join("\n")); process.exit(0);
