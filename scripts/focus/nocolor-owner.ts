/**
 * 地図で「施工・管理会社などだけ判明」（ベージュ）になっている建物について、
 * 日本語版ウィキペディアの記事から 所有者・運営者・事業主（開発・建築主）を探す
 *   npx tsx scripts/focus/nocolor-owner.ts [--limit=50]
 *
 * - 記事は Wikidata の番号があればそこから（正確）、なければ建物名で引く。記事に座標があれば 1.5km 以内か確かめる
 * - 読むところ
 *   1. 情報欄：「建築物」以外のテンプレート（ホテル・商業施設・競技場・博物館など）も含め、運営・所有者・事業主の欄
 *   2. 本文：「○○が所有」「運営は○○」「事業主は○○」のような書き方
 * - すべて未検証の参考情報。本文から拾ったものは review_flags に「本文から」と書く
 * 出力: data/ingest/jawiki/nocolor-owner.json（jawiki-by-name.ts と同じ形。publish.ts が読む）
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { companiesFromField } from "../lib/infobox";
import { expandHintsIndex, type HintBuilding, type HintsIndexFile } from "../../src/domain/hints";
import { buildingCompanyColor } from "../../src/domain/companyColors";
import { nameVariants } from "./jawiki-by-name";

const ROOT = join(import.meta.dirname, "..", "..");
const UA = `${process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1"} (low-volume article read)`;
const limit = Number(process.argv.find((a) => a.startsWith("--limit="))?.split("=")[1] ?? 0);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const OUT = join(ROOT, "data/ingest/jawiki/nocolor-owner.json");

type Rel = { role: string; label: string; company: string; company_id: string; jv: string | null; from: "情報欄" | "本文" };
const ROLE_LABEL: Record<string, string> = { owner: "所有者", operator: "運営者", developer: "開発・事業主" };

// ---- 情報欄 ----
/** 欄の名前 → 役割（建築物以外のテンプレートの欄名も含める。施工・設計は対象外） */
const FIELD: { re: RegExp; role: string }[] = [
  { re: /^(所有者?|オーナー|owner|所有会社|保有者)$/i, role: "owner" },
  { re: /^(運営(者|会社|主体|団体)?|管理運営(者)?|経営(者|会社|主体)?|指定管理者|operator|management|運行者)$/i, role: "operator" },
  { re: /^(デベロッパー|事業主体?|事業者|開発(者|事業者|会社)?|建築主|発注者|施主|developer)$/i, role: "developer" },
];

/** 記事中のすべての情報欄（{{Infobox …}} や {{建築物}} {{ホテル}} {{商業施設}} など）の欄を集める */
function allInfoboxFields(text: string): [string, string][] {
  const out: [string, string][] = [];
  const re = /\{\{\s*(Infobox[^|\n}]*|基礎情報[^|\n}]*|建築物|ホテル|商業施設|ショッピングセンター|競技場|スタジアム|体育館|博物館|美術館|図書館|劇場|ホール|施設|日本の駅|駅情報|大学|病院|遊園地|テーマパーク|水族館|動物園|公園)\s*[|\n]/gi;
  for (let m: RegExpExecArray | null; (m = re.exec(text)); ) {
    let depth = 0;
    let i = m.index;
    for (; i < text.length; i++) {
      if (text.startsWith("{{", i)) (depth++, i++);
      else if (text.startsWith("}}", i)) {
        depth--;
        i++;
        if (depth === 0) break;
      }
    }
    const body = text.slice(m.index + 2, i - 1);
    let d = 0;
    let cur = "";
    const parts: string[] = [];
    for (let k = 0; k < body.length; k++) {
      const two = body.slice(k, k + 2);
      if (two === "{{" || two === "[[") (d++, (cur += two), k++);
      else if (two === "}}" || two === "]]") (d--, (cur += two), k++);
      else if (body[k] === "|" && d === 0) (parts.push(cur), (cur = ""));
      else cur += body[k];
    }
    parts.push(cur);
    for (const p of parts.slice(1)) {
      const eq = p.indexOf("=");
      if (eq > 0) out.push([p.slice(0, eq).trim(), p.slice(eq + 1).trim()]);
    }
  }
  return out;
}

// ---- 本文 ----
/** 会社・団体らしい名前の終わり方 */
const ORG_TAIL =
  "(?:株式会社|有限会社|ホールディングス|HD|不動産|地所|建物|電鉄|鉄道|旅客鉄道|ホテルズ|ホテル|リゾート|開発|機構|公社|財団|協会|銀行|生命|保険|商事|物産|興業|観光|リート投資法人|投資法人|特定目的会社|合同会社|都市開発|グループ|市|県|都|府|区|町|村|大学|学園|新聞社|放送)";
const ORG = `((?:株式会社|一般財団法人|公益財団法人|一般社団法人|公益社団法人|独立行政法人|学校法人)?[^\\s、。「」『』（）()・，,：:|=]{1,28}?${ORG_TAIL})`;
const BODY_PATTERNS: { re: RegExp; role: string }[] = [
  { re: new RegExp(`(?:所有者|所有会社|オーナー|保有者)は${ORG}`, "g"), role: "owner" },
  { re: new RegExp(`${ORG}(?:が|の)(?:所有|保有)(?:する|し|している|していた|物件|である|。)`, "g"), role: "owner" },
  { re: new RegExp(`(?:運営者|運営会社|運営主体|運営|経営|管理運営|指定管理者)は${ORG}`, "g"), role: "operator" },
  { re: new RegExp(`${ORG}(?:が|の)(?:運営|経営|管理運営)(?:する|し|している|を行|。)`, "g"), role: "operator" },
  { re: new RegExp(`(?:事業主|事業者|建築主|施主|開発者|デベロッパー)は${ORG}`, "g"), role: "developer" },
  { re: new RegExp(`${ORG}(?:が|の)(?:開発|事業主|建築主|施主)(?:した|し|する|として|で|。)`, "g"), role: "developer" },
];
/** 本文から拾ってはいけない「名前」（文の一部を拾ったもの） */
const NOT_ORG = /^(同|当|本|この|その|現在|当時|日本|東京|大阪|地上|地下|市内|県内|都内|区内|町内|村内|ホテル|リゾート|グループ|開発|不動産|建物|株式会社|財団|協会|大学|ホールディングス)$/;

function plainText(wikitext: string): string {
  return wikitext
    .replace(/<ref[^>]*\/>|<ref[\s\S]*?<\/ref>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\{\{[^{}]*\}\}/g, "")
    .replace(/\{\{[^{}]*\}\}/g, "")
    .replace(/\[\[(?:ファイル|File|画像|Image):[^\]]*\]\]/gi, "")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/'''?/g, "")
    .replace(/<[^>]+>/g, "");
}

/** 名前の掃除。文の切れ端・中身のない名前は空文字を返す */
export function cleanOrg(raw: string): string {
  let n = raw
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^[^#]*#/, "") // [[記事#節]] の節名側を使う
    .replace(/[〈〉《》<>]/g, "")
    .trim();
  // 「当観覧車と同じく泉陽興業」「施設は広島市」→ 最後のひらがなより後ろ（会社名にひらがなはまず入らない）
  const m = n.match(/[ぁ-ゖ]([^ぁ-ゖ]+)$/);
  if (m && /[ぁ-ゖ]/.test(n)) n = m[1];
  n = n.replace(/^(以後|現在|当時|後に|同じく|旧|現)/, "").trim();
  if (n.length < 2 || n.length > 40) return "";
  if (/^[ァ-ヶー]{1,2}$/.test(n)) return ""; // 「エム」「ビー」のような切れ端
  if (/^(同社|同グループ|同社グループ|当社|公益財団|一般財団|株式会社|有限会社|指定管理者|リスト|個人施行者|信託受益権|インベストメント|(公益|一般)?(財団|社団)法人|独立行政法人|不明|未定)$/.test(n)) return "";
  if (/(街区|地区)$/.test(n) && !/再開発|組合|地区計画/.test(n)) return "";
  return n;
}

function bodyRelations(wikitext: string): Rel[] {
  const t = plainText(wikitext);
  const out: Rel[] = [];
  for (const { re, role } of BODY_PATTERNS) {
    re.lastIndex = 0;
    for (let m: RegExpExecArray | null; (m = re.exec(t)); ) {
      const name = cleanOrg(m[1]);
      if (!name || NOT_ORG.test(name)) continue;
      if (!out.some((r) => r.role === role && r.company === name)) out.push({ role, label: ROLE_LABEL[role], company: name, company_id: `jw:${name}`, jv: null, from: "本文" });
    }
  }
  return out;
}

function infoboxRelations(wikitext: string): Rel[] {
  const out: Rel[] = [];
  for (const [k, v] of allInfoboxFields(wikitext)) {
    const f = FIELD.find((x) => x.re.test(k));
    if (!f) continue;
    for (const c of companiesFromField(v.replace(/<!--[\s\S]*?-->/g, ""))) {
      const name = cleanOrg(c.name);
      if (name && !out.some((r) => r.role === f.role && r.company === name)) out.push({ role: f.role, label: ROLE_LABEL[f.role], company: name, company_id: `jw:${name}`, jv: c.jv, from: "情報欄" });
    }
  }
  return out;
}

// ---- 取得 ----
async function post(url: string, body: string) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    // 通信が切れても止まらず、待ってやり直す（2026-11-26 ECONNRESET で止まったため）
    const res = await fetch(url, { method: "POST", headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" }, body: `format=json&formatversion=2&${body}` }).catch(() => null);
    if (res?.ok) return res.json();
    if (!res) { await sleep(attempt * 10_000); continue; }
    await sleep((Number(res.headers.get("retry-after")) || attempt * 20) * 1000);
  }
  // 何度やり直してもつながらないときは、この塊を飛ばして続ける（全体を止めない）
  console.error(`
つながらないので飛ばす: ${url}`);
  return null;
}
const dist = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) * 111;

type Target = { cid: string; name: string; qid: string; lng: number | null; lat: number | null };

function targets(): Target[] {
  const ix = JSON.parse(readFileSync(join(ROOT, "public/data/hints/index.json"), "utf8")) as HintsIndexFile;
  const file = expandHintsIndex(ix);
  // Wikidata の番号は地域ファイルにだけある
  const qid = new Map<string, string>();
  const dir = join(ROOT, "public/data/hints/r");
  for (const f of readdirSync(dir)) {
    const r = JSON.parse(readFileSync(join(dir, f), "utf8")) as { buildings: Record<string, HintBuilding> };
    for (const [cid, b] of Object.entries(r.buildings)) if (b.wikidata_item) qid.set(cid, b.wikidata_item);
  }
  const out: Target[] = [];
  for (const [cid, b] of Object.entries(file.buildings)) {
    if (!b.items.length || buildingCompanyColor(b)) continue;
    const name = /^Q\d+$/.test(b.building_label) ? "" : b.building_label;
    out.push({ cid, name, qid: qid.get(cid) ?? "", lng: b.lng, lat: b.lat });
  }
  return out;
}

type Page = { title: string; text: string; coord: [number, number] | null };

async function fetchPages(titles: string[]): Promise<Map<string, Page>> {
  const pages = new Map<string, Page>();
  for (let i = 0; i < titles.length; i += 20) {
    const batch = titles.slice(i, i + 20);
    const j = await post("https://ja.wikipedia.org/w/api.php", `action=query&prop=revisions|coordinates&rvprop=content&rvslots=main&redirects=1&titles=${encodeURIComponent(batch.join("|"))}`);
    if (!j) continue;
    const to = new Map<string, string>();
    for (const r of [...(j.query.normalized ?? []), ...(j.query.redirects ?? [])] as { from: string; to: string }[]) to.set(r.from, r.to);
    const byTitle = new Map<string, { title: string; revisions?: { slots: { main: { content: string } } }[]; coordinates?: { lat: number; lon: number }[] }>();
    for (const p of j.query.pages) byTitle.set(p.title, p);
    for (const t of batch) {
      let x = t;
      for (let k = 0; k < 3 && to.has(x); k++) x = to.get(x)!;
      const p = byTitle.get(x);
      const text = p?.revisions?.[0]?.slots.main.content;
      if (!p || !text || /\{\{\s*(aimai|曖昧さ回避|Aimai)/i.test(text)) continue;
      pages.set(t, { title: p.title, text, coord: p.coordinates?.[0] ? [p.coordinates[0].lon, p.coordinates[0].lat] : null });
    }
    process.stderr.write(`\r記事 ${Math.min(i + 20, titles.length)}/${titles.length}`);
    await sleep(1000);
  }
  process.stderr.write("\n");
  return pages;
}

/** Wikidata の番号 → 日本語版ウィキペディアの記事名 */
async function sitelinks(qids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < qids.length; i += 50) {
    const j = await post("https://www.wikidata.org/w/api.php", `action=wbgetentities&props=sitelinks&sitefilter=jawiki&ids=${qids.slice(i, i + 50).join("|")}`);
    if (!j) continue;
    for (const [q, e] of Object.entries(j.entities ?? {}) as [string, { sitelinks?: { jawiki?: { title: string } } }][]) if (e.sitelinks?.jawiki) out.set(q, e.sitelinks.jawiki.title);
    await sleep(1000);
  }
  return out;
}

async function main() {
  let ts = targets();
  if (limit) ts = ts.slice(0, limit);
  const links = await sitelinks([...new Set(ts.map((t) => t.qid).filter(Boolean))]);
  // 1棟ごとの候補の記事名（Wikidata の記事を最優先、次に名前）
  const cand = new Map<string, { title: string; exact: boolean }[]>();
  for (const t of ts) {
    const list: { title: string; exact: boolean }[] = [];
    const wl = links.get(t.qid);
    if (wl) list.push({ title: wl, exact: true });
    if (t.name) for (const v of nameVariants(t.name)) if (!list.some((x) => x.title === v)) list.push({ title: v, exact: false });
    if (list.length) cand.set(t.cid, list);
  }
  console.error(`対象 ${ts.length}棟（Wikidata から記事が分かる ${[...ts].filter((t) => links.has(t.qid)).length}棟、名前で引く ${ts.filter((t) => t.name).length}棟）`);
  const pages = await fetchPages([...new Set([...cand.values()].flat().map((c) => c.title))]);

  const out: unknown[] = [];
  const stat = { 記事あり: 0, 見つかった: 0, 情報欄から: 0, 本文から: 0 };
  for (const t of ts) {
    for (const c of cand.get(t.cid) ?? []) {
      const pg = pages.get(c.title);
      if (!pg) continue;
      const flags: string[] = [];
      if (c.exact) flags.push("Wikidata の建物から記事を特定");
      else if (pg.coord && t.lng != null && t.lat != null) {
        if (dist(pg.coord, [t.lng, t.lat]) > 1.5) continue; // 同名の別の建物
        flags.push("建物名で記事を引き、記事の座標が近いことを確認");
      } else flags.push("建物名で記事を引いた（位置は未確認）");
      stat.記事あり++;
      const ib = infoboxRelations(pg.text);
      // 本文は情報欄で分からなかった役割だけ補う（本文の書き方からの拾い出しは誤りやすいため）
      const body = bodyRelations(pg.text).filter((r) => !ib.some((x) => x.role === r.role));
      const rels = [...ib, ...body];
      if (!rels.length) break;
      stat.見つかった++;
      if (ib.length) stat.情報欄から++;
      if (body.length) (stat.本文から++, flags.push(`本文から：${body.map((r) => `${r.label}=${r.company}`).join("、")}（未確認）`));
      out.push({
        title: t.name || pg.title,
        url: `https://ja.wikipedia.org/wiki/${encodeURIComponent(pg.title)}`,
        wikidata_item: t.qid || null,
        lng: t.lng,
        lat: t.lat,
        located_by: c.exact ? "Wikidata" : "建物名",
        osm_cid: t.cid,
        osm_name: t.name || null,
        relations: rels.map(({ from: _f, ...r }) => r),
        review_flags: flags,
      });
      break;
    }
  }
  // 前回までの結果は残す（今回の対象から外れた＝色が付いた建物の分も、記録として残す）
  const prev = existsSync(OUT) ? (JSON.parse(readFileSync(OUT, "utf8")).buildings as { osm_cid: string }[]) : [];
  const have = new Set((out as { osm_cid: string }[]).map((b) => b.osm_cid));
  for (const b of prev) if (!have.has(b.osm_cid)) out.push(b);
  writeFileSync(OUT, JSON.stringify({ fetched_at: new Date().toISOString(), buildings: out }, null, 1) + "\n");
  console.log({ 対象: ts.length, ...stat, 出力: out.length });
}

if (process.argv[1]?.endsWith("nocolor-owner.ts")) main();
