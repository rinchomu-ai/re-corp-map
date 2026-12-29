/**
 * 建物記録（tatemonokiroku.com・Blogger）の記事を、東京23区以外の都市の建物の形に当てて pending に出す（残り仕事10番）
 *   npx tsx scripts/focus/tatemono-cities.ts fetch   → ../re-corp-map-work/tatemono/*.json（取得済みのページは取り直さない）
 *   npx tsx scripts/focus/tatemono-cities.ts match   → data/focus/pending/tatemono-cities.json
 * 照合は bb-cities-match.ts と同じ考え方：住所を国土地理院で座標にし、
 *   名前が近い建物（150m以内）→ 名前一致。なければ、番地まで分かった点を含む名前のない建物で階数が±1 → 「未確認（位置だけで対応）」
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TileLocator, nameSimilarity } from "../lib/locate";

const ROOT = join(import.meta.dirname, "..", "..");
const W = join(ROOT, "..", "re-corp-map-work");
const DIR = join(W, "tatemono");
const SITE = "www.tatemonokiroku.com";
const PAGE = 150;
const CITIES = /(大阪市|名古屋市|横浜市|福岡市|札幌市|神戸市|京都市)/;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Post = { title: string; url: string; text: string };

const strip = (h: string) => h.replace(/<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, "\n").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\n+/g, "\n");
/** 「所 在 地／…」のように字の間が空いた項目名も読む */
const field = (t: string, k: string) => {
  const names = k.split("|").map((x) => [...x].join("[ 　]*")).join("|");
  return t.match(new RegExp(`(?:^|\\n)[ 　]*(?:${names})[ 　]*[／/:：][ 　]*([^\\n]+)`))?.[1]?.trim() ?? null;
};
const clean = (s: string) => s.normalize("NFKC").replace(/[(（][^)）]*[)）]?/g, "").replace(/株式会社|有限会社|合同会社|一般社団法人|社団法人|財団法人|一級建築士事務所/g, "").replace(/\s+.*$/, "").trim();
const split = (v: string | null) =>
  (v ?? "")
    .split(/[、,/／]|(?<![ァ-ヶー])・|・(?![ァ-ヶー])|共同企業体|JV/)
    .map(clean)
    .filter((c) => c.length >= 2 && !/^不明|^[-－?？]+$|^なし$|^他$|^ほか/.test(c));

async function fetchAll() {
  mkdirSync(DIR, { recursive: true });
  for (let i = 1; ; i += PAGE) {
    const f = join(DIR, `${i}.json`);
    let page: Post[];
    if (existsSync(f)) page = JSON.parse(readFileSync(f, "utf8"));
    else {
      const r = await fetch(`http://${SITE}/feeds/posts/default?alt=json&max-results=${PAGE}&start-index=${i}`, { headers: { "user-agent": "Mozilla/5.0" } });
      if (!r.ok) throw new Error(`${i}件目から：${r.status}`);
      const j = (await r.json()) as any;
      page = (j.feed.entry ?? []).map((e: any) => ({
        title: e.title.$t,
        url: e.link.find((l: any) => l.rel === "alternate")?.href ?? "",
        text: strip(e.content?.$t ?? "").split("【入居テナント】")[0],
      }));
      if (page.length) writeFileSync(f, JSON.stringify(page));
      await wait(1000);
    }
    console.log(i, page.length);
    if (!page.length) break;
  }
}

async function match() {
  const posts: Post[] = [];
  for (let i = 1; existsSync(join(DIR, `${i}.json`)); i += PAGE) posts.push(...JSON.parse(readFileSync(join(DIR, `${i}.json`), "utf8")));
  const geoFile = join(DIR, "geo.json");
  const geo: Record<string, { p: [number, number]; title: string } | null> = existsSync(geoFile) ? JSON.parse(readFileSync(geoFile, "utf8")) : {};
  const geocode = async (q: string) => {
    if (q in geo) return geo[q];
    const r = await fetch("https://msearch.gsi.go.jp/address-search/AddressSearch?q=" + encodeURIComponent(q)).then((x) => x.json()).catch(() => undefined);
    await wait(200);
    if (r === undefined) return null; // 通信の失敗は覚えない
    return (geo[q] = r[0] ? { p: r[0].geometry.coordinates, title: r[0].properties?.title ?? "" } : null);
  };
  const tiles = await TileLocator.open(join(W, "out", "japan-buildings.pmtiles"));
  const res: Record<string, any> = {};
  const by: Record<string, { 記事: number; 名前一致: number; 位置だけ: number; 関係: number }> = {};
  const seen = new Set<string>();
  for (const p of posts) {
    const addr = field(p.text, "所在地");
    const city = addr?.match(CITIES)?.[1];
    if (!addr || !city || seen.has(p.url)) continue;
    seen.add(p.url);
    const s = (by[city] ??= { 記事: 0, 名前一致: 0, 位置だけ: 0, 関係: 0 });
    s.記事++;
    const gc = field(p.text, "施工者|施工会社|施工"), designer = field(p.text, "設計者|設計会社|設計"), owner = field(p.text, "建築主|事業主|発注者");
    if (!gc && !designer && !owner) continue;
    const q = addr.normalize("NFKC").replace(/〒?\s*\d{3}-?\d{4}\s*/, "").split(/[、,(\s]/)[0].trim();
    const g = await geocode(q);
    if (!g) continue;
    const near = (await tiles.near(g.p[0], g.p[1], 150)).filter((b) => b.d < 150);
    const title = field(p.text, "名称") ?? p.title;
    const old = field(p.text, "旧名称|旧称") ?? "";
    const titles = [title, p.title, ...title.split(/[（）()]/), ...old.split(/[、,／（）()]/)].map((x) => x.trim()).filter((x) => x.length >= 3);
    const nm = near
      .map((b) => ({ b, sim: b.name ? Math.max(...titles.map((t) => nameSimilarity(t, b.name))) : 0 }))
      .filter((x) => x.sim >= 0.6)
      .sort((a, b) => b.sim - a.sim || a.b.d - b.b.d)[0];
    const fl = Number(p.text.normalize("NFKC").match(/地上\s*(\d+)\s*階/)?.[1]);
    let hit: (typeof near)[number] | undefined = nm?.b;
    let how = nm ? `名前一致・住所から${Math.round(nm.b.d)}m` : "";
    // 町や丁目の中心で当てないよう、番地まで分かった住所だけ
    if (!hit && /\d/.test(g.title.normalize("NFKC").replace(/\d+丁目/g, ""))) {
      hit = near.find((b) => b.d === 0 && !b.name && fl && b.levels && Math.abs(b.levels - fl) <= 1);
      how = "位置だけ（名前未照合・未確認）";
    }
    if (!hit) continue;
    const done = field(p.text, "竣工年月|竣工");
    const rel: any[] = [];
    for (const [role, v, lab] of [["general_contractor", gc, "施工者"], ["designer", designer, "設計者"], ["developer", owner, "建築主"]] as const)
      for (const c of split(v)) rel.push({ role, company: c, source_url: p.url, note: `${nm ? "" : "未確認（位置だけで対応）。"}${lab} ${v}。${title}（${q}${done ? `、竣工${done}` : ""}）建物記録。照合:${how}` });
    if (!rel.length) continue;
    s[nm ? "名前一致" : "位置だけ"]++;
    s.関係 += rel.length;
    const prev = res[hit.cid];
    const y = Number(done?.match(/(19|20)\d\d/)?.[0]);
    res[hit.cid] = { name: hit.name ?? title, relations: [...(prev?.relations ?? []), ...rel], unknown: [], ...(y && !prev ? { completed_year: y } : {}) };
  }
  writeFileSync(geoFile, JSON.stringify(geo));
  writeFileSync(join(ROOT, "data", "focus", "pending", "tatemono-cities.json"), JSON.stringify(res, null, 1) + "\n");
  console.log("記事", posts.length);
  console.table(by);
  console.log("建物", Object.keys(res).length, "関係", Object.values(res).reduce((a: number, e: any) => a + e.relations.length, 0));
  await tiles.close();
}

void (process.argv[2] === "fetch" ? fetchAll() : match());
