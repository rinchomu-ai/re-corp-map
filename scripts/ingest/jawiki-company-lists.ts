/**
 * J-REIT・ゼネコンのウィキペディア記事にある「保有物件」「施工案件」の一覧から、建物との関係候補を作る
 *   npx tsx scripts/ingest/jawiki-company-lists.ts [--only=記事名の一部]
 *
 * 1. 対象：題名が「〜投資法人」の記事（所有者）、参考情報で施工の多い会社の記事（施工）
 * 2. 節の見出しで一覧を探す（売却済み・過去の節は除く）→ 箇条書き・表から建物名とリンクを取り出す
 * 3. リンク先の記事の座標 → 全国タイルの建物。建物名の一致（または Wikidata タグ一致）を必須にする
 *    リンクのない名前は、全国で同名の建物が1棟だけのときに限り対応付ける
 *
 * 記事本文は保存せず、建物名・会社・出典URLだけを残す。すべて未検証の候補。
 * 出力: data/ingest/jawiki/company-lists.json（jawiki-buildings.ts と同じ形。publish.ts が読む）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUILDING_LIKE, extractEntries, pickSections, splitSections, type ListEntry } from "../lib/listSections";
import { nameSimilarity, normName, TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "..", "..");
const OUT = join(ROOT, "data/ingest/jawiki");
const UA = `${process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1"} (low-volume list read)`;
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const NAME_INDEX = process.env.NAME_INDEX_FILE ?? join(ROOT, "../re-corp-map-work/out/osm-name-index.json");
const only = process.argv.find((a) => a.startsWith("--only="))?.split("=")[1];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const KINDS = {
  reit: {
    role: "owner",
    label: "所有者",
    include: /所有|保有|ポートフォリオ|運用資産|運用物件|物件/,
    exclude: /売却|譲渡|過去|旧|取得予定|脚注|関連|注釈|出典|外部リンク/,
    flag: "J-REITの記事の保有物件一覧から（記事の更新時点。売却済み・共有持分の可能性あり）",
  },
  gc: {
    role: "general_contractor",
    label: "施工",
    include: /施工|実績|主な(建築|工事|作品|建物|物件)|作品|手がけた/,
    exclude: /不祥事|脚注|関連|注釈|出典|外部リンク|CM|提供|広告|社長|沿革|グループ|住宅地|団地|土木|ダム|橋|トンネル|鉄道|日本国外|海外/,
    flag: "ゼネコンの記事の施工案件一覧から（JV・一部工事・改修の可能性あり）",
  },
  // 不動産会社（デベロッパー）の記事の主な物件の一覧（--dev。2026-11-25 追加）
  dev: {
    role: "developer",
    label: "開発・事業主",
    include: /主な(物件|開発|保有|事業|建物|分譲|ビル|マンション|施設|プロジェクト|実績)|保有物件|開発物件|所有物件|管理物件|運営物件|分譲マンション|主要物件|物件一覧|オフィスビル|商業施設|ホテル|プロジェクト|開発実績|手がけた/,
    exclude: /売却|譲渡|過去|旧|不祥事|脚注|関連|注釈|出典|外部リンク|CM|提供|広告|社長|沿革|グループ会社|子会社|関係会社|事業所|拠点|支店|営業所|日本国外|海外|住宅地|団地/,
    flag: "不動産会社の記事の主な物件の一覧から（記事の更新時点。共同事業・売却済みの可能性あり）",
  },
} as const;
type Kind = keyof typeof KINDS;
const DEV = process.argv.includes("--dev");

async function api(params: string, post = false) {
  for (let attempt = 1; attempt <= 6; attempt++) {
    const url = "https://ja.wikipedia.org/w/api.php";
    const q = `format=json&formatversion=2&${params}`;
    const res = post
      ? await fetch(url, { method: "POST", headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" }, body: q })
      : await fetch(`${url}?${q}`, { headers: { "User-Agent": UA } });
    if (res.ok) return res.json();
    const wait = Number(res.headers.get("retry-after")) || attempt * 20;
    console.error(`jawiki HTTP ${res.status}、${wait}秒待って再試行`);
    await sleep(wait * 1000);
  }
  throw new Error("jawiki API failed");
}

interface Target {
  kind: Kind;
  title: string;
  qid: string;
  company: string;
}

async function reitTargets(): Promise<Target[]> {
  const titles = new Set<string>();
  for (const q of ["intitle:投資法人", "投資法人 リート", "投資法人 ポートフォリオ"]) {
    const j = await api(`action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=500&srnamespace=0`);
    for (const x of j.query.search as { title: string }[]) if (/投資法人$/.test(x.title)) titles.add(x.title);
    await sleep(1000);
  }
  const out: Target[] = [];
  const list = [...titles];
  for (let i = 0; i < list.length; i += 50) {
    const j = await api(`action=query&prop=pageprops&ppprop=wikibase_item&redirects=1&titles=${encodeURIComponent(list.slice(i, i + 50).join("|"))}`);
    for (const p of j.query.pages as { title: string; pageprops?: { wikibase_item?: string } }[])
      if (p.pageprops?.wikibase_item && !out.some((o) => o.title === p.title)) out.push({ kind: "reit", title: p.title, qid: p.pageprops.wikibase_item, company: p.title });
    await sleep(1000);
  }
  return out;
}

/** 参考情報で施工の建物が3棟以上ある会社（Wikidata ID あり）→ 日本語版ウィキペディアの記事 */
async function gcTargets(): Promise<Target[]> {
  const f = join(ROOT, "data/ingest/hints-full.json");
  if (!existsSync(f)) return [];
  const h = JSON.parse(readFileSync(f, "utf8")) as { buildings: Record<string, { items: { role: string; company: string; company_wikidata: string }[] }> };
  const count = new Map<string, { name: string; n: number }>();
  for (const b of Object.values(h.buildings))
    for (const i of b.items)
      if (i.role === "general_contractor" && /^Q\d+$/.test(i.company_wikidata)) {
        const c = count.get(i.company_wikidata) ?? { name: i.company, n: 0 };
        c.n++;
        count.set(i.company_wikidata, c);
      }
  const qids = [...count].filter(([, c]) => c.n >= 3).map(([q]) => q);
  const out: Target[] = [];
  for (let i = 0; i < qids.length; i += 50) {
    const res = await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=sitelinks&sitefilter=jawiki&ids=${qids.slice(i, i + 50).join("|")}`, { headers: { "User-Agent": UA } });
    const j = (await res.json()) as { entities: Record<string, { sitelinks?: { jawiki?: { title: string } } }> };
    for (const [q, e] of Object.entries(j.entities)) {
      const t = e.sitelinks?.jawiki?.title;
      if (t) out.push({ kind: "gc", title: t, qid: q, company: count.get(q)!.name });
    }
    await sleep(1000);
  }
  return out;
}

async function wikitexts(titles: string[]): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  for (let i = 0; i < titles.length; i += 20) {
    const j = await api(`action=query&prop=revisions&rvprop=content&rvslots=main&redirects=1&titles=${encodeURIComponent(titles.slice(i, i + 20).join("|"))}`, true);
    const back = new Map<string, string>();
    for (const r of (j.query.redirects ?? []) as { from: string; to: string }[]) back.set(r.to, r.from);
    for (const p of j.query.pages as { title: string; revisions?: { slots: { main: { content: string } } }[] }[]) {
      const t = p.revisions?.[0]?.slots.main.content;
      if (t) m.set(back.get(p.title) ?? p.title, t);
    }
    await sleep(1500);
  }
  return m;
}

interface ArticleInfo {
  title: string;
  qid: string | null;
  coord: [number, number] | null;
}
/** リンク先記事の座標・Wikidata ID（リダイレクトをたどる） */
async function articleInfo(links: string[]): Promise<Map<string, ArticleInfo>> {
  const m = new Map<string, ArticleInfo>();
  for (let i = 0; i < links.length; i += 50) {
    const batch = links.slice(i, i + 50);
    const j = await api(`action=query&prop=coordinates|pageprops&ppprop=wikibase_item&colimit=max&redirects=1&titles=${encodeURIComponent(batch.join("|"))}`, true);
    const to = new Map<string, string>();
    for (const r of [...((j.query.normalized ?? []) as { from: string; to: string }[]), ...((j.query.redirects ?? []) as { from: string; to: string }[])]) to.set(r.from, r.to);
    const pages = new Map<string, { title: string; coordinates?: { lat: number; lon: number }[]; pageprops?: { wikibase_item?: string } }>();
    for (const p of j.query.pages) pages.set(p.title, p);
    for (const l of batch) {
      let t = l;
      for (let k = 0; k < 3 && to.has(t); k++) t = to.get(t)!;
      const p = pages.get(t);
      if (!p) continue;
      m.set(l, { title: p.title, qid: p.pageprops?.wikibase_item ?? null, coord: p.coordinates?.[0] ? [p.coordinates[0].lon, p.coordinates[0].lat] : null });
    }
    if ((i / 50) % 20 === 0) console.error(`  リンク先 ${Math.min(i + 50, links.length)}/${links.length}`);
    await sleep(1200);
  }
  return m;
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  let targets: Target[] = DEV
    ? (JSON.parse(readFileSync(join(ROOT, "data/focus/dev-sources.json"), "utf8")) as [string, string][])
        .map(([name]) => name.replace(/（.*?）/g, ""))
        .filter((n, i, a) => a.indexOf(n) === i)
        .map((n) => ({ kind: "dev" as Kind, title: n, qid: `jw:${n}`, company: n }))
    : [...(await reitTargets()), ...(await gcTargets())];
  if (only) targets = targets.filter((t) => t.title.includes(decodeURIComponent(only)));
  console.error(`対象 ${targets.length}記事（REIT ${targets.filter((t) => t.kind === "reit").length}、ゼネコン ${targets.filter((t) => t.kind === "gc").length}）`);

  const texts = await wikitexts(targets.map((t) => t.title));
  const entries: { target: Target; section: string; entry: ListEntry }[] = [];
  const perArticle: { title: string; kind: Kind; sections: string[]; entries: number; matched: number }[] = [];
  for (const t of targets) {
    const w = texts.get(t.title);
    const k = KINDS[t.kind];
    const picked = w ? pickSections(splitSections(w), k.include, k.exclude) : [];
    const before = entries.length;
    for (const p of picked) for (const e of extractEntries(p.text)) entries.push({ target: t, section: p.title, entry: e });
    perArticle.push({ title: t.title, kind: t.kind, sections: picked.map((p) => p.title), entries: entries.length - before, matched: 0 });
  }
  console.error(`一覧の項目 ${entries.length}件（リンクあり ${entries.filter((e) => e.entry.link).length}）`);

  const info = await articleInfo([...new Set(entries.map((e) => e.entry.link).filter((l): l is string => !!l))]);
  const tiles = existsSync(TILES) ? await TileLocator.open(TILES) : null;
  const nameIndex: Map<string, { cid: string; lng: number; lat: number }[]> = existsSync(NAME_INDEX) ? new Map(Object.entries(JSON.parse(readFileSync(NAME_INDEX, "utf8")))) : new Map();

  const out: unknown[] = [];
  let unmatched = 0;
  for (const { target, section, entry } of entries) {
    const k = KINDS[target.kind];
    const a = entry.link ? info.get(entry.link) : undefined;
    const label = (a?.title ?? entry.name).replace(/\s*\(.*\)$/, "");
    let cid: string | null = null;
    let pt: [number, number] | null = null;
    let osmName: string | null = null;
    const flags: string[] = [k.flag];
    // (1) リンク先記事の座標 → 建物（名前の一致 or Wikidata タグ一致を必須）
    if (a?.coord && tiles) {
      const b = await tiles.at(a.coord[0], a.coord[1]);
      if (b) {
        const sim = Math.max(nameSimilarity(label, b.name), nameSimilarity(entry.name, b.name));
        if (a.qid && b.wikidata === a.qid) flags.push("地図の建物のWikidataタグと一致");
        else if (b.exact && b.name && sim >= 0.6) flags.push("記事の座標と建物名で照合");
        else if (b.exact && !b.name && BUILDING_LIKE.test(label)) flags.push("地図の建物に名前がなく、記事の座標だけで照合");
        else b.cid = "";
        if (b.cid) {
          cid = b.cid;
          pt = a.coord;
          osmName = b.name;
        }
      }
    }
    // (2) 名前だけ：全国で同名の建物が1棟だけのとき
    if (!cid) {
      for (const n of [label, entry.name]) {
        const hits = nameIndex.get(normName(n));
        if (hits?.length === 1) {
          cid = hits[0].cid;
          pt = [hits[0].lng, hits[0].lat];
          osmName = n;
          flags.push("建物名だけで照合（同名の建物は全国に1棟）");
          break;
        }
      }
    }
    if (!cid) {
      unmatched++;
      continue;
    }
    perArticle.find((p) => p.title === target.title)!.matched++;
    out.push({
      title: osmName ?? label,
      url: `https://ja.wikipedia.org/wiki/${encodeURIComponent(target.title)}#${encodeURIComponent(section)}`,
      wikidata_item: a?.qid ?? null,
      lng: pt?.[0] ?? null,
      lat: pt?.[1] ?? null,
      located_by: flags[1],
      osm_cid: cid,
      osm_name: osmName,
      relations: [{ role: k.role, label: k.label, company: target.company, company_id: target.qid, jv: null }],
      review_flags: flags,
    });
  }
  await tiles?.close();
  writeFileSync(
    join(OUT, DEV ? "developer-lists.json" : "company-lists.json"),
    JSON.stringify({ fetched_at: new Date().toISOString(), source: "日本語版ウィキペディア（J-REIT・ゼネコンの記事の一覧。CC BY-SA 4.0 の記事から事実情報のみ抽出）", per_article: perArticle, buildings: out }, null, 1) + "\n",
  );
  const byKind = (kind: Kind) => out.filter((o) => (o as { relations: { role: string }[] }).relations[0].role === KINDS[kind].role).length;
  console.log({ articles: targets.length, with_list: perArticle.filter((p) => p.entries).length, entries: entries.length, matched: out.length, reit_owner: byKind("reit"), gc: byKind("gc"), unmatched });
}

if (process.argv[1]?.endsWith("jawiki-company-lists.ts")) main();
