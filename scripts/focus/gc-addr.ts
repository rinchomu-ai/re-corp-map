/**
 * 地図に当たらなかった施工実績を、法人の所在地に出てくるビル名から番地を知って建物に当てる（2027-01-01）
 *   npx tsx scripts/focus/gc-addr.ts → data/focus/tenants/gc-addr.json   手順は docs/効率的な調べ方.md 2.35
 * 入力：gc-unmatched-1229.json（施工実績）、gcaddr-hit.json（実績→同じ名前が出てくる法人の所在地）、gcaddr-g*.json（所在地→住居番号の座標）
 * 建物の決め方：点から8m以内の棟のうち、所在地の一番上の階（1402号室なら14階）に届く高さの棟が1つだけ。別の名前の建物は使わない
 */
import { readFileSync, writeFileSync } from "node:fs";
import { TileLocator, nameSimilarity } from "../lib/locate";
const J = (f: string) => JSON.parse(readFileSync(f, "utf8")), W = "../re-corp-map-work/";
const works = J(W + "gc-unmatched-1229.json"), hit = J(W + "gcaddr-hit.json") as Record<string, string[][]>, H = J("public/data/hints/index.json");
const geo = Object.assign({}, ...[1, 2, 3].map((i) => J(`${W}opendata/gcaddr-g${i}.json`))) as Record<string, [string, number, number][]>;
const N = (s: string) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/[\s・･.,'’\-‐－―ー&()（）「」]/g, "").replace(/ビルディング|ビルヂング/g, "ビル");
const key = (r: string[]) => (r[0] + r[1] + r[2]).normalize("NFKC").replace(/\s+/g, "").replace(/[（(].*?[)）]/g, "").split(/[、,]/)[0].slice(0, 60);
const floor = (s: string) => { let f = 0; const t = s.normalize("NFKC"); for (const m of t.matchAll(/(\d{1,2})\s*(?:階|F(?![a-z]))/gi)) f = Math.max(f, +m[1]); for (const m of t.matchAll(/(?<!\d)(\d{3,4})(?:号室?|室)?(?!\d|番|丁)/g)) { const k = Math.floor(+m[1] / 100); if (k >= 2 && k <= 60) f = Math.max(f, k); } return f; };
const tiles = await TileLocator.open(W + "out/japan-buildings.pmtiles");
const out: Record<string, { name: string; lng: number; lat: number; relations: object[]; checked_at: string }> = {}; const c: Record<string, number> = {}, ng: string[] = [], ok: string[] = [];
const inc = (k: string) => (c[k] = (c[k] ?? 0) + 1);
for (const [i, rows] of Object.entries(hit)) {
  const w = works[+i], ps = rows.map((r) => geo[key(r)]?.[0]).filter(Boolean); if (!ps.length) { inc("座標なし"); continue; }
  if (ps.some((p) => Math.hypot((p[1] - ps[0][1]) * 91e3, (p[2] - ps[0][2]) * 111e3) > 60)) { inc("場所が2つ以上"); continue; }
  const top = Math.max(...rows.map((r) => floor(r[2]))), near = await tiles.near(ps[0][1], ps[0][2], 100), title = String(w.title).normalize("NFKC").replace(/\(仮称\)/, "").trim();
  const nm = (b: { cid: string; name: string | null }) => b.name || H.buildings[b.cid]?.[0] || "", sim = (b: { cid: string; name: string | null }) => { const x = N(nm(b)), y = N(title); return !!x && (x === y || (x.length > 4 && y.includes(x)) || (y.length > 4 && x.includes(y)) || nameSimilarity(nm(b), title) > 0.8); };
  const same = near.filter(sim), lv = (b: { levels?: number | null; height?: number | null }) => b.levels ?? (b.height ? b.height / 2.8 : 0);
  let b = same.length === 1 ? same[0] : null, how = "同じ名前の建物";
  if (!same.length) { const cand = near.filter((x) => x.d <= 14 && !/garage|roof|shed|carport/.test(x.building ?? "")), tall = cand.filter((x) => top >= 4 && lv(x) >= top * 0.85); if (top >= 4 && tall.length === 1) { b = tall[0]; how = "番地と階数"; } else if (top < 4 && cand.length && cand[0].d <= 8 && (!cand[1] || cand[1].d - cand[0].d >= 7) && lv(cand[0]) >= 3) { b = cand[0]; how = "番地のいちばん近い棟"; } }
  if (!b) { inc(same.length > 1 ? "同じ名前が2棟以上" : "建物が1つに決まらない"); continue; }
  if (how !== "同じ名前の建物" && nm(b)) { inc(how + "・別の名前の建物だった"); ng.push(`${title}／${nm(b)}`); continue; }
  const has = (H.buildings[b.cid]?.[4] ?? []).filter((q: number[]) => q[1] === 1).map((q: number[]) => H.companies[q[0]][1]); if (has.length) { const t = has.some((x: string) => w.builders.some((y: string) => N(x).includes(N(y)) || N(y).includes(N(x)))); inc("施工会社あり・" + (t ? "一致" : "違い")); if (!t) ng.push(`${title}：${w.builders.join("・")}／${has.join("・")}`); continue; }
  inc("採用：" + how); ok.push(`${title}→${w.builders.join("・")}（${how}・${top}階以上・${Math.round(lv(b))}階）`);
  const e = (out[b.cid] ??= { name: nm(b) || title, lng: ps[0][1], lat: ps[0][2], checked_at: "2027-01-01", relations: [] });
  for (const g of w.builders as string[]) e.relations.push({ role: "general_contractor", company: g, source_url: w.url, note: `${w.company}の施工実績「${title}」（${w.loc}${w.year ? "・" + w.year : ""}）。法人の所在地に出てくる同じビル名の番地と${how === "番地と階数" ? "階数" : "建物"}から、この建物と判断。未確認` });
}
await tiles.close(); writeFileSync("data/focus/tenants/gc-addr.json", "{\n" + Object.entries(out).map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n") + "\n}\n");
console.log(c, "建物", Object.keys(out).length); console.log("採用:", ok.filter((_, i) => i % Math.ceil(ok.length / 20) === 0).join(" / ")); console.log("合わない:", ng.slice(0, 25).join(" ｜ ")); process.exit(0);
