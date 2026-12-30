/**
 * ゼネコンの施工実績のうち、office-gc.mjs で地図の建物に当てられなかったもの（unmatched2.json）を、名前の書き方をそろえて当て直す（2026-12-30）
 *   npx tsx scripts/focus/gc-rematch.ts [unmatched.json] [出力.json]
 * 前は、都道府県が「関東外」としか分からない実績や、発注者名・街区名・括弧の付いた名前、全国の「資料の建物名」を使えていなかった。
 * 確認済みにするのは、名前がそろい、都道府県に矛盾がなく、階数・高さ・竣工年・発注者のどれかも合うものだけ。
 * 今の施工会社と違うもの（食い違い）と、名前しか合わないものは、取り込まずに別の一覧に分ける。
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalCompany } from "../../src/domain/companyName";

const ROOT = join(import.meta.dirname, "../..");
const WORK = join(ROOT, "../re-corp-map-work");
const [inFile = join(WORK, "office-gc/unmatched2.json"), outFile = join(ROOT, "data/focus/pending/gc-rematch-20261230.json")] = process.argv.slice(2);
const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));
type Item = { gc: string; company: string; title: string; url: string; pref: string; loc: string; year: string; scale: string; design: string; clients: string[]; builders: string[]; type: string; listOnly?: boolean; designBuild?: boolean; why: string };
type B = { cid: string; lng: number; lat: number; names: Set<string>; label?: string };

const nfkc = (s: string) => String(s ?? "").normalize("NFKC").replace(/<br\s*\/?>/gi, " ").replace(/<[a-z/][^>]*>/gi, "").replace(/&amp;/g, "&").trim();
const key = (s: string) =>
  nfkc(s).toLowerCase().replace(/株式会社|\(株\)|合同会社|一般社団法人|学校法人|医療法人(社団|財団)?|社会福祉法人|独立行政法人/g, "").replace(/ビルヂング|ビルディング|building|bldg\.?/g, "ビル").replace(/ヴ([ァィェォ])/g, (_, c) => ({ ァ: "バ", ィ: "ビ", ェ: "ベ", ォ: "ボ" })[c as string]!).replace(/tower/g, "タワー")
    .replace(/[\s・･\-ー－―‐—–_.,、。'’‘"“”&!:/|~〜「」『』【】\[\]<>()*＊]/g, "");
const GENERIC = /(ビル|本社|本店|支店|社屋|タワー|センター|会館|庁舎|事務所|本館|新館|別館|棟|館|オフィス|スクエア|プラザ|新|マンション|ホテル|レジデンス|ハイツ|コーポ|パーク|学校|病院|駅前|中央|第[一二三\d]|\d|丁目|計画)/g;
const PREF1 = /^(東京都|北海道|(?:京都|大阪)府|.{2,3}県)/;

/** 実績の題名から、建物の名前の候補（短すぎる・一般的すぎるものは除く） */
export function nameVariants(title: string, clients: string[]): string[] {
  const t = nfkc(title);
  const raw = new Set<string>([t]);
  const clean = (s: string) => s.replace(/^[(（]?仮称[)）]?\s*/, "").replace(/(の?新築|建設|建替|建て替え)?(工事|事業|計画|プロジェクト)$/, "").trim();
  for (const m of t.matchAll(/[(（「『【]([^)）」』】]{4,})[)）」』】]/g)) raw.add(m[1].replace(/^(旧称?|旧名|現|通称)[:：\s]*/, "旧").replace(/^旧/, ""));
  raw.add(t.replace(/[(（【][^)）】]*[)）】]?/g, " ").trim());
  for (const s of [...raw]) for (const c of clients) if (s.startsWith(nfkc(c)) && s.length > nfkc(c).length + 3) raw.add(s.slice(nfkc(c).length).trim());
  for (const s of [...raw]) {
    const w = s.split(/\s+/);
    if (w.length > 1) for (const from of [1, 2]) if (w.slice(from).join("").length >= 6) raw.add(w.slice(from).join(" "));
  }
  const out = new Set<string>();
  for (const s of raw) {
    const k = key(clean(s));
    if (k.length >= 5 && k.replace(GENERIC, "").length >= 3) out.add(k);
  }
  return [...out];
}
export const floorsOf = (scale: string): number | null => {
  const s = nfkc(scale);
  const m = s.match(/地上\s*(\d+)\s*(?:階|F)|(\d+)\s*階建|B\d+[-~](\d+)F|造\s*(\d+)\s*階|(\d+)\s*F\b/);
  const n = Number(m?.slice(1).find(Boolean));
  return n > 0 && n < 70 ? n : null;
};
const yearOf = (s: string) => Number(nfkc(s).match(/(19[2-9]\d|20[0-3]\d)/)?.[1]) || null;

async function main() {
  // ---- 地図の建物と、その名前 ----
  const all = new Map<string, B>(), byName = new Map<string, Set<string>>();
  const put = (cid: string, lng: number | null, lat: number | null, name: string | null | undefined, label = false) => {
    if (!name || lng == null || lat == null || !/^(way|relation)\//.test(cid)) return;
    let b = all.get(cid);
    if (!b) all.set(cid, (b = { cid, lng, lat, names: new Set() }));
    if (label) b.label = name;
    for (const n of nfkc(name).split(";").flatMap((x) => [x, x.replace(/[(（][^)）]*[)）]/g, ""), ...[...x.matchAll(/[(（]([^)）]{5,})[)）]/g)].map((m) => m[1])])) {
      const k = key(n);
      if (k.length < 5) continue;
      b.names.add(k);
      (byName.get(k) ?? byName.set(k, new Set()).get(k)!).add(cid);
    }
  };
  const index = read(join(WORK, "out/osm-name-index.json")) as Record<string, { cid: string; lng: number; lat: number }[]>;
  for (const [n, l] of Object.entries(index)) for (const e of l) put(e.cid, e.lng, e.lat, n);
  const items: Record<string, { role: string; company: string; flags?: string[] }[]> = {};
  for (const f of readdirSync(join(ROOT, "public/data/hd")))
    for (const [cid, h] of Object.entries(read(join(ROOT, "public/data/hd", f)) as Record<string, { building_label: string | null; lng: number; lat: number; items: { role: string; company: string; flags?: string[] }[] }>)) {
      put(cid, h.lng, h.lat, h.building_label, true);
      items[cid] = h.items;
    }
  const research = read(join(ROOT, "data/focus/research.json")).buildings as Record<string, { name: string | null; completed_year?: number; relations: { role: string; company: string; note?: string }[]; memo?: string }>;
  const tags = read(join(ROOT, "data/curated/building-tags.json")) as Record<string, [number | null, number | null, string | null]>;
  const text = read(join(ROOT, "public/data/heights/text.json")).heights as Record<string, (number | null)[]>;
  const listH = existsSync(join(WORK, "list-heights.json")) ? (read(join(WORK, "list-heights.json")) as Record<string, number>) : {};
  const yearsOf = (cid: string) => {
    const ys = new Set<number>();
    if (research[cid]?.completed_year) ys.add(research[cid].completed_year!);
    for (const s of [...(research[cid]?.relations ?? []).map((r) => r.note ?? ""), research[cid]?.memo ?? "", ...(items[cid] ?? []).flatMap((i) => i.flags ?? [])]) for (const m of nfkc(s).matchAll(/竣工(?:年月|年|日)?[:：\s]*(19[2-9]\d|20[0-3]\d)|(19[2-9]\d|20[0-3]\d)年[^。]{0,6}竣工/g)) ys.add(Number(m[1] ?? m[2]));
    return [...ys];
  };
  // ---- 都道府県（国土地理院の逆ジオコーダ。結果は覚える）----
  const cacheFile = join(WORK, "gc-rematch-pref.json");
  const prefs: Record<string, string | null> = existsSync(cacheFile) ? read(cacheFile) : {};
  const muni = read(join(ROOT, "public/data/muni.json")) as Record<string, string>;
  let asked = 0;
  const prefOf = async (b: B): Promise<string | null> => {
    if (!(b.cid in prefs)) { // 高さ（list-heights.json）は公開時の dist/data から作業フォルダへ写したもの
      const r = await fetch(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${b.lat}&lon=${b.lng}`).then((x) => x.json()).catch(() => null);
      const name = r?.results ? muni[String(Number(r.results.muniCd))] : null;
      if (!r) return null;
      prefs[b.cid] = name ?? null;
      if (++asked % 200 === 0) writeFileSync(cacheFile, JSON.stringify(prefs)), console.error("問い合わせ", asked);
      await new Promise((x) => setTimeout(x, 60));
    }
    return prefs[b.cid];
  };
  const KANTO = /^(東京都|神奈川県|埼玉県|千葉県|茨城県|栃木県|群馬県)/;
  const RENOV = /改修|改築|増築|増改築|リニューアル|内装|耐震|外壁|外装|修繕|補強|保存|復原|復元|解体|連絡通路|デッキ|駐車場|駐輪場|コンバージョン|リノベ|設備|模様替|[ⅡⅢ二三]期|\d期/;

  const src = read(inFile) as Item[];
  const ok: Record<string, { name: string; relations: object[] }> = {}, conflict: object[] = [], nameOnly: object[] = [];
  const stat = { 実績: src.length, 対象外: 0, 名前なし: 0, 複数で決まらない: 0, 矛盾: 0, 名前だけ: 0, 食い違い: 0, 当たり: 0, 都道府県違い: 0, 既にある: 0 };
  for (const it of src) {
    if (it.pref === "海外" || !/^新築/.test(it.type) || RENOV.test(it.title) || !it.builders?.length || !it.url) { stat.対象外++; continue; }
    const floors = floorsOf(it.scale), year = yearOf(it.year);
    let cids: string[] = [];
    for (const v of nameVariants(it.title, it.clients ?? [])) if (byName.has(v)) { cids = [...byName.get(v)!]; break; }
    if (!cids.length) { stat.名前なし++; continue; }
    const score = (cid: string) => {
      const lv = tags[cid]?.[1] ?? text[cid]?.[1] ?? null, h = listH[cid] ?? tags[cid]?.[0] ?? null, ys = yearsOf(cid);
      const why: string[] = [], bad: string[] = [];
      if (floors && lv) Math.abs(lv - floors) <= (floors >= 10 ? 1 : 0) ? why.push(`階数一致（${floors}階）`) : Math.abs(lv - floors) >= 3 && bad.push(`階数（実績${floors}階・地図${lv}階）`);
      if (floors && h) {
        if (h < floors * 2.6 || h > floors * 6.5 + 12) bad.push(`高さ（実績${floors}階・地図${h}m）`);
        else if (floors >= 12 && h > floors * 2.8 && h < floors * 5.5) why.push(`高さも合う（${Math.round(h)}m・${floors}階）`);
      }
      if (year && ys.length) ys.some((y) => Math.abs(y - year) <= 1) ? why.push(`竣工年一致（${year}年）`) : ys.every((y) => Math.abs(y - year) > 3) && bad.push(`竣工年（実績${year}年・記録${ys.join("・")}年）`);
      const cs = new Set((it.clients ?? []).map(canonicalCompany));
      if ((items[cid] ?? []).some((i) => ["developer", "owner"].includes(i.role) && cs.has(canonicalCompany(i.company)))) why.push("発注者一致");
      return { cid, why, bad };
    };
    const row = (cid: string, extra: object) => ({ cid, 地図: all.get(cid)!.label ?? [...all.get(cid)!.names][0], 場所: prefs[cid], 実績: nfkc(it.title), 施工: it.builders, 発注: it.clients, 階数: floors, 年: year, url: it.url, ...extra });
    // 都道府県が合うものだけにする
    if (cids.length > 12) { stat.複数で決まらない++; continue; }
    // 先に手元のデータで見て、階数・高さ・竣工年・発注者のどれも合わないものは問い合わせない
    const pre = new Map(cids.map((c) => [c, score(c)]));
    if (![...pre.values()].some((x) => x.why.length && !x.bad.length)) {
      if ([...pre.values()].every((x) => x.bad.length)) stat.矛盾++;
      else { stat.名前だけ++; if (cids.length === 1) nameOnly.push(row(cids[0], {})); }
      continue;
    }
    const fit: string[] = [];
    for (const c of cids) {
      const p = await prefOf(all.get(c)!);
      if (!p) continue;
      const want = PREF1.exec(nfkc(it.pref))?.[1] ?? PREF1.exec(nfkc(it.loc))?.[1] ?? null;
      if (want ? !p.startsWith(want) : it.pref === "関東" ? !KANTO.test(p) : it.pref === "関東外" ? KANTO.test(p) : false) continue;
      const city = nfkc(it.loc).replace(PREF1, "").replace(/^(東京都|大阪府|京都府|北海道|.{2,3}県)/, "").match(/^[^\d\s]{1,8}?[市区町村]/)?.[0];
      if (city && !p.includes(city)) continue;
      fit.push(c);
    }
    if (!fit.length) { stat.都道府県違い++; continue; }
    const s = fit.map((c) => pre.get(c)!);
    let good = s.filter((x) => x.why.length && !x.bad.length);
    if (good.length > 1) {
      const top = Math.max(...good.map((x) => x.why.length));
      good = good.filter((x) => x.why.length === top);
      const a = all.get(good[0].cid)!;
      if (good.length > 1 && good.some((x) => Math.hypot((all.get(x.cid)!.lng - a.lng) * 91000, (all.get(x.cid)!.lat - a.lat) * 111000) > 150)) { stat.複数で決まらない++; continue; }
      good = good.slice(0, 1);
    }
    if (!good.length) {
      if (s.every((x) => x.bad.length)) stat.矛盾++;
      else { stat.名前だけ++; if (fit.length === 1) nameOnly.push(row(s[0].cid, {})); }
      continue;
    }
    const { cid, why } = good[0];
    const cur = (items[cid] ?? []).filter((i) => i.role === "general_contractor").map((i) => canonicalCompany(i.company.replace(/[(（].*/, "")));
    const mine = it.builders.map(canonicalCompany);
    if (cur.length && mine.every((m) => cur.includes(m))) { stat.既にある++; continue; }
    if (cur.length && !mine.some((m) => cur.includes(m))) { stat.食い違い++; conflict.push(row(cid, { 今の施工: cur, 根拠: why })); continue; }
    stat.当たり++;
    const note = [nfkc(it.title), it.year && `竣工${nfkc(it.year).replace(/^竣工/, "")}`, it.type, floors && `地上${floors}階`, ...why, "名前をそろえて照合"].filter(Boolean).join("／");
    const b = (ok[cid] ??= { name: all.get(cid)!.label ?? nfkc(it.title), relations: [] });
    const add = (role: string, company: string, pre = "") => {
      const c = canonicalCompany(company).replace(/（旧：[^）]*）$/, "");
      if (!c || (items[cid] ?? []).some((i) => i.role === role && canonicalCompany(i.company) === c) || (b.relations as { role: string; company: string }[]).some((r) => r.role === role && r.company === c)) return;
      b.relations.push({ role, company: c, source_url: it.url, note: pre + note });
    };
    it.builders.forEach((c) => add("general_contractor", c, it.builders.length > 1 ? "共同企業体の構成会社／" : ""));
    for (const c of it.clients ?? []) add("developer", c, "建築主（発注者）／");
    for (const c of nfkc(it.design).split(/[、,／/]|\s{2,}/)) if (/(設計|建築|事務所|アーキテク|デザイン|architect)/i.test(c) && c.length <= 25 && !/監理|共同企業体|JV|[(（]/.test(c)) add("designer", c.trim(), "設計／");
  }
  writeFileSync(cacheFile, JSON.stringify(prefs));
  for (const [c, b] of Object.entries(ok)) if (!b.relations.length) delete ok[c];
  writeFileSync(outFile, JSON.stringify(ok, null, 1) + "\n");
  writeFileSync(outFile.replace(/\.json$/, "-conflict.json"), JSON.stringify(conflict, null, 1) + "\n");
  writeFileSync(outFile.replace(/\.json$/, "-nameonly.json"), JSON.stringify(nameOnly, null, 1) + "\n");
  const rel = Object.values(ok).reduce((n, b) => n + b.relations.length, 0);
  console.log({ ...stat, 建物: Object.keys(ok).length, 関係: rel, 施工が初めて付く建物: Object.keys(ok).filter((c) => !(items[c] ?? []).some((i) => i.role === "general_contractor")).length });
}
if (process.argv[1]?.replace(/\\/g, "/").endsWith("gc-rematch.ts")) await main();
