/**
 * TOKYO RENT のブランド特集の建物（scripts/focus/tokyorent-brands.mjs の結果）が、地図でブランドの会社と結び付いているかを数え、
 * 結び付いていない建物を「位置で対応・未確認」の関係として追加用 JSON にする。
 *   npx tsx scripts/focus/tokyorent-match.ts
 *   → data/focus/pending/tokyorent-match.json（ブランドごとの割合と建物ごとの結果）
 *   → data/focus/pending/tokyorent-add.json（merge-research.mjs に渡す追加分）
 * 2026-12-06 ユーザー指示「このなかのブランドひとつずつ調べて今何％入っているのか調べて。同時に増やして」。
 *
 * - 「入っている」= その位置の地図の建物に、ブランドの会社が（ブランド表の名前当て or 調査結果 research.json で）付いている
 * - 会社は、建物名がブランド表の行に合えばその行の会社、合わなければ特集ページのブランドの会社（下の PAGE）
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "..", "..");
const rd = (p: string) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));

type Role = "developer" | "owner" | "operator";
/** 特集ページのブランド → 会社（名前がブランド表に合わないときに使う） */
const PAGE: Record<string, { label: string; company: string; role: Role }> = {
  moriliving: { label: "HILLS/RoP（森ビル）", company: "森ビル", role: "operator" },
  latour: { label: "ラ・トゥール", company: "住友不動産", role: "operator" },
  parkaxis: { label: "パークアクシス", company: "三井不動産レジデンシャル", role: "operator" },
  parkhabio: { label: "ザ・パークハビオ", company: "三菱地所レジデンス", role: "developer" },
  comforia: { label: "コンフォリア", company: "東急不動産", role: "operator" },
  residia: { label: "レジディア", company: "伊藤忠リート・マネジメント", role: "operator" },
  castalia: { label: "カスタリア", company: "大和ハウスリート投資法人", role: "owner" },
  homat: { label: "ホーマット", company: "藤和不動産", role: "developer" },
  daiichimansions: { label: "第一マンションズ", company: "相互住宅（旧 第一生命住宅）", role: "developer" },
  sumitomo: { label: "シティハウス/シティタワー", company: "住友不動産", role: "developer" },
  mitsui: { label: "パークコート/パークタワー", company: "三井不動産レジデンシャル", role: "developer" },
  parkhouse: { label: "ザ・パークハウス", company: "三菱地所レジデンス", role: "developer" },
  branz: { label: "ブランズ", company: "東急不動産", role: "developer" },
  proud: { label: "プラウド", company: "野村不動産", role: "developer" },
  brillia: { label: "ブリリア", company: "東京建物", role: "developer" },
  morimoto: { label: "ディアナ/ピアース", company: "モリモト", role: "developer" },
};

type Row = { brand: string; id: string; name: string; lat: number | null; lng: number | null; addr: string | null };
const rows: Row[] = rd("data/focus/pending/tokyorent-brands.json").rows;
const brandFile = rd("data/curated/brands.json") as { brands: { id: string; name: string; company: string; role: string; pattern: string; inside?: string; flags?: string }[] };
const brands = brandFile.brands.map((b) => ({ ...b, re: new RegExp(b.inside ? `(?:${b.pattern})|(?:${b.inside})` : b.pattern, b.flags ?? "") }));
const rel = new Map<string, Set<string>>();
for (const b of rd("data/ingest/brands/relations.json").buildings as { cid: string; company: string }[]) (rel.get(b.cid) ?? rel.set(b.cid, new Set()).get(b.cid)!).add(b.company);
const research = (JSON.parse(readFileSync(process.env.RESEARCH_FILE ?? join(ROOT, "data/focus/research.json"), "utf8")).buildings ?? {}) as Record<string, { relations?: { company: string }[] }>;
for (const [cid, v] of Object.entries(research)) for (const r of v.relations ?? []) (rel.get(cid) ?? rel.set(cid, new Set()).get(cid)!).add(r.company);

const core = (s: string) => s.replace(/（.*?）|\(.*?\)/g, "").replace(/株式会社|投資法人|レジデンシャル|レジデンス/g, "").trim();
const sameCo = (a: string, b: string) => !!a && !!b && (a === b || core(a).includes(core(b)) || core(b).includes(core(a)));

const tiles = await TileLocator.open(process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles"));
type Res = Row & { cid: string | null; mapName: string | null; exact: boolean; sure: boolean; company: string; role: Role; tableBrand: string | null; status: "入っている" | "別の会社" | "結び付きなし" | "建物なし" | "位置なし" };
// 地図の建物名が掲載名と同じ建物らしいか（別の名前の建物に当たったときは足さない：掲載ページの地図の点が隣の建物に落ちることがある）
const LATIN: [RegExp, string][] = [[/comforia/gi, "コンフォリア"], [/residia/gi, "レジディア"], [/castalia/gi, "カスタリア"], [/brillia/gi, "ブリリア"], [/proud/gi, "プラウド"], [/branz/gi, "ブランズ"], [/park ?axis/gi, "パークアクシス"], [/park ?court/gi, "パークコート"], [/park ?tower/gi, "パークタワー"], [/park ?homes/gi, "パークホームズ"], [/pias/gi, "ピアース"], [/park ?habio/gi, "パークハビオ"], [/la ?tour/gi, "ラトゥール"]];
const key = (s: string) => LATIN.reduce((t, [re, k]) => t.replace(re, k), s.normalize("NFKC")).replace(/[\s・･\-ー－()（）]|ザ|THE|棟|EAST|WEST|NORTH|SOUTH|[A-Z]$/gi, "").toLowerCase();
function bigram(x: string, y: string): number {
  const grams = (s: string) => new Set([...s].map((_, i) => s.slice(i, i + 2)).filter((g) => g.length === 2));
  const gx = grams(x), gy = grams(y);
  if (!gx.size || !gy.size) return 0;
  let n = 0;
  for (const g of gx) if (gy.has(g)) n++;
  return n / Math.min(gx.size, gy.size);
}
function similar(a: string, b: string): boolean {
  const x = key(a), y = key(b);
  if (!x || !y) return false;
  if (x.includes(y) || y.includes(x)) return true;
  return bigram(x, y) >= 0.5;
}
// 地図の建物名の索引（../re-corp-map-work/out/osm-name-index.json：名前 → [{cid,lng,lat}]）の、東京都のあたりの分
const nameIdx = new Map<string, { cid: string; name: string }[]>();
{
  const idx = JSON.parse(readFileSync(join(ROOT, "../re-corp-map-work/out/osm-name-index.json"), "utf8")) as Record<string, { cid: string; lng: number; lat: number }[]>;
  for (const [nm, xs] of Object.entries(idx)) {
    const tk = xs.filter((x) => x.lng > 138.9 && x.lng < 140.0 && x.lat > 35.4 && x.lat < 35.95);
    if (!tk.length) continue;
    const k = key(nm);
    const cur = nameIdx.get(k) ?? [];
    for (const x of tk) if (!cur.some((c) => c.cid === x.cid)) cur.push({ cid: x.cid, name: nm });
    nameIdx.set(k, cur);
  }
}
/** TOKYO RENT の建物 id → 地図の建物（目で確かめたもの。2026-12-06） */
const MANUAL: Record<string, string> = {
  "136749": "way/148788518", // ピアース虎ノ門 = 地図の「PIAS TORANOMON」
};
const res: Res[] = [];
for (const r of rows) {
  const nm = r.name.normalize("NFKC").replace(/\s+/g, "");
  const hit = brands.find((b) => b.re.test(nm));
  const page = PAGE[r.brand];
  const company = hit?.company ?? page.company;
  const role = (hit?.role as Role) ?? page.role;
  let cid: string | null = null, mapName: string | null = null, exact = false;
  let byName = false, manual = false;
  if (r.lat && r.lng) {
    const t = await tiles.at(r.lng, r.lat, 40);
    if (t?.cid) (cid = t.cid), (mapName = t.name ?? null), (exact = t.exact);
    // 点が別の名前の建物（隣の建物）に落ちたときは、まわり約90mで掲載名に似た名前の建物を探し、あればそちらにする（2026-12-06）
    if (!cid || (mapName && !similar(mapName, r.name))) {
      const nb = (await tiles.near(r.lng, r.lat, 150)).find((b) => b.name && similar(b.name, r.name));
      if (nb) (cid = nb.cid), (mapName = nb.name), (exact = true);
      // タワーなら、まわり約60mで15階以上の名前のない建物がちょうど1つあればそれにする（隣の低い建物に点が落ちることがある）
      else if (/タワー|tower/i.test(r.name)) {
        const tall = (await tiles.near(r.lng, r.lat, 100)).filter((b) => (b.levels ?? 0) >= 15 && !b.name);
        if (tall.length === 1) (cid = tall[0].cid), (mapName = null), (exact = true);
      }
    }
    // 目で確かめたもの（英字の名前などで機械では似ていると言えないもの）
    const m = MANUAL[r.id];
    if (m) (cid = m), (mapName = mapName ?? null), (exact = true), (manual = true);
  } else {
    // 掲載が終わって位置が取れないものは、地図の建物名（東京都のあたり）で1件に絞れれば、その建物にする。
    // 同じ名前がなければ、似た名前（どちらかがもう一方を含む・2文字の並びが7割以上同じ）で1件に絞れるもの
    let hits = nameIdx.get(key(r.name));
    if (!hits?.length) {
      const k = key(r.name);
      const xs = k.length >= 5 ? [...nameIdx.entries()].filter(([n]) => n.length >= 5 && (n.includes(k) || k.includes(n) || bigram(n, k) >= 0.7)) : [];
      hits = xs.length === 1 ? xs[0][1] : undefined;
    }
    if (hits?.length === 1) (cid = hits[0].cid), (mapName = hits[0].name), (exact = true), (byName = true);
  }
  // 足してよいか：名前がない建物なら点がその形の中にあるとき、名前があれば掲載名と似ているとき
  // 点が建物の形のすぐ外（約15m以内）で、いちばん近いのが名前のない建物なら、それにする（地図の点が道路側に少しずれることが多い）
  let nearD = Infinity;
  if (cid && !exact && !mapName && r.lat && r.lng) nearD = (await tiles.near(r.lng, r.lat, 40))[0]?.d ?? Infinity;
  const sure = !!cid && (manual || (mapName ? similar(mapName, r.name) : exact || nearD <= 25));
  const have = cid ? rel.get(cid) : undefined;
  const status = !r.lat && !byName ? "位置なし" : !cid ? "建物なし" : have && [...have].some((c) => sameCo(c, company)) ? "入っている" : have?.size ? "別の会社" : "結び付きなし";
  res.push({ ...r, cid, mapName, exact, sure, company, role, tableBrand: hit?.name ?? null, status });
}
await tiles.close();

const summary = Object.entries(PAGE).map(([k, p]) => {
  const xs = res.filter((r) => r.brand === k);
  const n = xs.length, ok = xs.filter((r) => r.status === "入っている").length;
  return { brand: p.label, 建物: n, 入っている: ok, 割合: n ? Math.round((ok / n) * 1000) / 10 : 0, 掲載終了: xs.filter((r) => r.status === "位置なし").length, 地図に建物なし: xs.filter((r) => r.status === "建物なし").length, 別の建物かも: xs.filter((r) => r.cid && !r.sure && r.status !== "入っている").length };
});
const all = res.length, okAll = res.filter((r) => r.status === "入っている").length;
writeFileSync(join(ROOT, "data/focus/pending/tokyorent-match.json"), JSON.stringify({ at: new Date().toISOString(), 全体: { 建物: all, 入っている: okAll, 割合: Math.round((okAll / all) * 1000) / 10 }, summary, rows: res }, null, 1) + "\n");

// 追加分：地図の建物があり、ブランドの会社がまだ付いていないもの（同じ建物に複数の棟が当たれば1つにまとめる）
const add: Record<string, { name: string; relations: { role: Role; company: string; source_url: string; note: string }[] }> = {};
for (const r of res) {
  if (!r.cid || !r.sure || r.status === "入っている" || !r.company) continue;
  const e = (add[r.cid] ??= { name: r.mapName || r.name, relations: [] });
  if (e.relations.some((x) => x.company === r.company && x.role === r.role)) continue;
  e.relations.push({
    role: r.role,
    company: r.company,
    source_url: (r as { addr_src?: string }).addr_src ?? (r.lat ? `https://tokyorent.jp/search/vacancy/${r.id}/` : "https://tokyorent.jp/selection/brand/"),
    note: `TOKYO RENT のブランド特集「${PAGE[r.brand].label}」に「${r.name}」として掲載。地図の建物${r.mapName ? `（${r.mapName}）` : ""}とは${(r as { addr_src?: string }).addr_src ? `マンションナビの住所（${r.addr}）の位置` : r.lat ? "掲載ページの地図の位置" : "名前（東京都のあたりで同じ名前は1棟だけ）"}で対応・未確認`,
  });
}
writeFileSync(join(ROOT, "data/focus/pending/tokyorent-add.json"), JSON.stringify(add, null, 1) + "\n");
console.table(summary);
console.log("全体", all, "入っている", okAll, `${((okAll / all) * 100).toFixed(1)}%`, "追加する建物", Object.keys(add).length);
