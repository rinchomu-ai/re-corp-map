/**
 * 日本語版ウィキペディアの公共施設の記事（博物館・図書館・公園・体育館・動物園・水族館の情報欄）から、
 * 設置者・所有者・運営者（指定管理者を含む）・施工を取り出し、地図の建物に結び付ける
 *   npx tsx scripts/public-facilities/jawiki-facilities.ts [--limit=N]
 * 出力: data/public-facilities/jawiki-facilities.json（publish.ts が jawiki-buildings と同じ形で読む）
 *
 * - 全国の公共施設を1か所にまとめた公開一覧は無いため、施設記事の情報欄を全国一覧の代わりに使う
 * - 「設置者」は所有者とは別の関係（role=other、ラベル「設置者」）。所有者を設置者で補わない
 * - 館長・園長など個人の欄は読まない。会社・団体名だけを取り出す（本文は保存しない。CC BY-SA 4.0 の記事から事実のみ）
 * - 位置は記事の座標 → 全国建物タイル。公園など建物が無いものは地図に出ない（publish.ts で除外）
 * - API は 1.5 秒間隔、429 は retry-after を待つ。結果はすべて未確認
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { companiesFromField, infoboxFields } from "../lib/infobox";
import { nameSimilarity, normName, TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "../..");
const UA = `${process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1"} (low-volume infobox read)`;
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const limit = Number(process.argv.find((a) => a.startsWith("--limit="))?.split("=")[1] ?? 0);
const TEMPLATES = ["博物館", "Infobox 図書館", "体育館", "動物園", "水族館", "公園", "ホール概要", "野球場情報ボックス", "日本の学校", "病院", "Infobox 日本の学校", "Infobox 病院", "道の駅", "Infobox 道の駅", "日本の大学", "Infobox 日本の大学", "大学", "空港", "Infobox 空港"];
const TEMPLATE_RE = /\{\{\s*(博物館|Infobox 図書館|図書館|体育館|動物園|水族館|公園|ホール概要|野球場情報ボックス|日本の学校|Infobox 日本の学校|病院|Infobox 病院|道の駅|Infobox 道の駅|日本の大学|Infobox 日本の大学|大学|空港|Infobox 空港)\s*[|\n]/;
const FIELDS: { re: RegExp; role: string; label: string }[] = [
  { re: /^(設置者|設置主体|設置|開設者|開設主体)$/, role: "other", label: "設置者" },
  { re: /^(所有者|所有|所有主体)$/, role: "owner", label: "所有者" },
  { re: /^(運営|運営者|運営主体|運営団体|管理|管理者|管理運営|管理運営者|指定管理者|運営管理|管理・運営|運営会社)$/, role: "operator", label: "運営・管理" },
  { re: /^施工(者|会社)?$/, role: "general_contractor", label: "施工" },
];
const KIND_ONLY = /^((公益|一般)?(財団|社団)法人|(地方)?独立行政法人|国立研究開発法人|株式会社|有限会社|学校法人|社会福祉法人|特定非営利活動法人|NPO法人)$/;
// 個人名を拾わないよう、団体・自治体らしい名前だけを残す
const ORG = /(法人|会社|株式|有限|協会|財団|社団|事業団|公社|機構|組合|協議会|共同事業体|グループ|JV|大学|学園|委員会|[都道府県市区町村]$|[都道府県市区町村]教育委員会|省|庁|国$|センター|クラブ|振興会|連盟|パートナーズ)/;

async function api(params: string) {
  for (let attempt = 1; attempt <= 6; attempt++) {
    let wait = attempt * 20;
    try {
      const res = await fetch(`https://ja.wikipedia.org/w/api.php?format=json&formatversion=2&maxlag=5&${params}`, { headers: { "User-Agent": UA, "Api-User-Agent": "re-corp-map/0.1" } });
      if (res.ok) {
        const j = await res.json();
        if (!j.error) return j;
      }
      wait = Number(res.headers.get("retry-after")) || wait;
      console.error(`jawiki HTTP ${res.status}`);
    } catch (e) {
      console.error(`jawiki 通信エラー ${(e as Error).message}`);
    }
    console.error(`${wait}秒待って再試行`);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
  throw new Error("jawiki API failed");
}

async function listArticles(): Promise<string[]> {
  const titles = new Set<string>();
  for (const t of TEMPLATES) {
    let cont = "";
    do {
      const j = await api(`action=query&list=embeddedin&eititle=${encodeURIComponent("Template:" + t)}&einamespace=0&eilimit=500${cont}`);
      for (const x of j.query.embeddedin as { title: string }[]) titles.add(x.title);
      cont = j.continue?.eicontinue ? `&eicontinue=${encodeURIComponent(j.continue.eicontinue)}` : "";
      await new Promise((r) => setTimeout(r, 1500));
    } while (cont && (!limit || titles.size < limit));
  }
  const all = [...titles];
  return limit ? all.slice(0, limit) : all;
}

function companyIds(): Map<string, string> {
  const m = new Map<string, string>();
  const f = join(ROOT, "data/ingest/hints-full.json");
  if (!existsSync(f)) return m;
  const h = JSON.parse(readFileSync(f, "utf8")) as { buildings: Record<string, { items: { company: string; company_wikidata: string }[] }> };
  for (const b of Object.values(h.buildings)) for (const i of b.items) if (/^Q\d+$/.test(i.company_wikidata)) m.set(normName(i.company), i.company_wikidata);
  return m;
}

async function main() {
  // 以前に読んだ記事は読み直さない（結果に追記する）
  const OUTF = join(ROOT, "data/public-facilities/jawiki-facilities.json");
  const prev = existsSync(OUTF) ? (JSON.parse(readFileSync(OUTF, "utf8")) as { buildings: { title: string }[]; read_titles?: string[] }) : { buildings: [] };
  const done = new Set<string>([...(prev.read_titles ?? []), ...prev.buildings.map((b) => b.title)]);
  const titles = (await listArticles()).filter((t) => !done.has(t));
  console.error(`施設記事 ${titles.length}件`);
  const ids = companyIds();
  const tiles = existsSync(TILES) ? await TileLocator.open(TILES) : null;
  const out: unknown[] = [...prev.buildings];
  const save = (read: string[]) =>
    writeFileSync(
      OUTF,
      JSON.stringify({ fetched_at: new Date().toISOString(), source: "日本語版ウィキペディア 施設記事の情報欄（CC BY-SA 4.0 の記事から事実情報のみ抽出）", read_titles: [...done, ...read], buildings: out }, null, 1),
    );
  const st = { articles: titles.length, with_relations: 0, located: 0, building: 0 };
  for (let i = 0; i < titles.length; i += 50) {
    const j = await api(
      `action=query&prop=revisions|coordinates|pageprops&rvprop=content&rvslots=main&ppprop=wikibase_item&colimit=max&redirects=1&titles=${encodeURIComponent(titles.slice(i, i + 50).join("|"))}`,
    );
    for (const p of j.query.pages as { title: string; revisions?: { slots: { main: { content: string } } }[]; coordinates?: { lat: number; lon: number }[]; pageprops?: { wikibase_item?: string } }[]) {
      const text = p.revisions?.[0]?.slots.main.content;
      if (!text) continue;
      const fields = infoboxFields(text, TEMPLATE_RE);
      const rels: { role: string; label: string; company: string; company_id: string; jv: string | null }[] = [];
      for (const [k, v] of fields) {
        const fr = FIELDS.find((f) => f.re.test(k));
        if (!fr) continue;
        // 「[[公益財団法人]][[東京都歴史文化財団]]」のように法人の種類だけが別リンクの書き方は、次の名前とつなげる
        const raw = companiesFromField(v);
        const merged: typeof raw = [];
        for (let x = 0; x < raw.length; x++) {
          if (KIND_ONLY.test(raw[x].name.replace(/\s/g, ""))) {
            if (raw[x + 1] && !KIND_ONLY.test(raw[x + 1].name)) merged.push({ ...raw[x + 1], name: raw[x].name.replace(/\s/g, "") + raw[x + 1].name });
            x++;
          } else merged.push(raw[x]);
        }
        for (const c of merged) {
          if (!ORG.test(c.name) || c.name.length > 60) continue;
          if (rels.some((r) => r.role === fr.role && r.company === c.name)) continue;
          rels.push({ role: fr.role, label: fr.label, company: c.name, company_id: ids.get(normName(c.name)) ?? `jw:${c.name}`, jv: c.jv });
        }
      }
      if (!rels.length) continue;
      st.with_relations++;
      const pt: [number, number] | null = p.coordinates?.[0] ? [p.coordinates[0].lon, p.coordinates[0].lat] : null;
      const b = pt && tiles ? await tiles.at(pt[0], pt[1]) : null;
      const label = p.title.replace(/\s*\(.*\)$/, "");
      const sim = b ? nameSimilarity(label, b.name) : 0;
      const flags: string[] = ["ウィキペディアの施設記事の情報欄から自動取得（未確認）"];
      if (pt) st.located++;
      if (!pt) flags.push("記事から位置を特定できず");
      else if (!b) flags.push("位置に地図の建物がない");
      else {
        if (!b.exact) flags.push("位置が建物の外（近くの建物に対応付け）");
        if (b.name && sim < 0.4) flags.push(`建物名が一致しない（地図：${b.name}）`);
        if (b.exact && !(b.name && sim < 0.4)) st.building++;
      }
      out.push({
        title: p.title,
        url: `https://ja.wikipedia.org/wiki/${encodeURIComponent(p.title)}`,
        wikidata_item: p.pageprops?.wikibase_item ?? null,
        lng: pt?.[0] ?? null,
        lat: pt?.[1] ?? null,
        osm_cid: b?.cid ?? null,
        osm_name: b?.name ?? null,
        relations: rels,
        review_flags: flags,
        source: "jawiki",
      });
    }
    if ((i / 50) % 20 === 0) save(titles.slice(0, i + 50));
    if ((i / 50) % 20 === 0) console.error(`  ${Math.min(i + 50, titles.length)}/${titles.length}`, st);
    await new Promise((r) => setTimeout(r, 1500));
  }
  await tiles?.close();
  save(titles);
  console.log(st);
}

await main();
