/**
 * 未検証の参考情報（Wikidata 由来）の索引と、フィルター判定。
 * 確認済み関係（Relationship）とは別系統で扱い、結果も別集合として返す。
 */
import { tenureMatches } from "./tenure";
import { abbrOf } from "./companyNotes";
import { isReitName, type MapMode } from "./logic";
import { canonicalCompany, companyKey, roleAliasCompany } from "./companyName";
import { isLastingRole, type Company, type Role } from "./types";

export interface HintItem {
  key: string;
  role: string;
  role_label: string;
  company: string;
  company_wikidata: string;
  valid_from: string | null;
  valid_to: string | null;
  reference_urls: string[];
  flags: string[];
  /** 推定（位置だけで結び付けた・名前の一部だけ合った・同名の法人やブランドから推した）。画面では「推定」の印を付ける */
  estimated?: boolean;
  /** 情報源：wikidata / official_site（公式サイトの物件一覧） */
  source?: "wikidata" | "official_site" | "jawiki" | "osm" | "brand" | "research" | "houjin";
  /**
   * 所有形態と建物の持分（REIT の公式サイトの記載のまま）。
   * 「建物の所有割合」であり、SPC・ファンドへの出資比率ではない。補完・100%への調整はしない
   */
  ownership?: { building: string | null; land: string | null; building_share_pct: number | null; share_text: string | null; source_url: string };
}
export interface HintBuilding {
  building_label: string;
  wikidata_item: string;
  lng: number | null;
  lat: number | null;
  items: HintItem[];
}
export interface HintsFile {
  generated_at: string;
  /** 会社の売上高（百万円、概算・並び順専用） */
  company_revenue_million_jpy?: Record<string, number>;
  /** 不動産業と判定された会社（Wikidata の QID） */
  company_real_estate?: string[];
  buildings: Record<string, HintBuilding>;
}

/** 参考情報の企業ID（確認済み企業の company_id と衝突しないよう接頭辞を付ける） */
export const hintCompanyId = (qid: string) => `wd:${qid}`;
export const isHintCompanyId = (id: string) => id.startsWith("wd:");

export interface HintCompany {
  id: string;
  name: string;
  revenue: number | null;
  is_real_estate: boolean;
  cids: Set<string>;
  byRole: Map<string, Set<string>>;
}

export interface HintIndex {
  byCid: Map<string, HintBuilding>;
  companies: Map<string, HintCompany>;
}

export function buildHintIndex(file: HintsFile | null): HintIndex {
  const g = hintIndexSteps(file);
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
}
/** 索引を作る処理を途中で区切れるようにしたもの（全国で約21万棟あり、一度に作ると1秒ほど画面が止まるため。2026-12-22） */
export function* hintIndexSteps(file: HintsFile | null): Generator<void, HintIndex> {
  const byCid = new Map<string, HintBuilding>();
  const companies = new Map<string, HintCompany>();
  if (!file) return { byCid, companies };
  const realEstate = new Set(file.company_real_estate ?? []);
  // 書き方違い・支店などの同じ会社は、最初に出た会社の番号と、まとめた名前にそろえる（2026-11-30）
  const repByKey = new Map<string, { wd: string; name: string }>();
  // 会社名の正規化は重い（正規表現が何本も走る）ので、同じ書き方は1回だけ計算する。約35万件の関係で約82,000通り（2026-12-08）
  const keyOf = new Map<string, string>();
  let n = 0;
  for (const cid in file.buildings) {
    const b = file.buildings[cid];
    if (++n % 500 === 0) yield;
    byCid.set(cid, b);
    for (const i of b.items) {
      i.company = roleAliasCompany(i.company, i.role); // 施工の「鹿島」→ 鹿島建設 など（役割を見て寄せる）
      let k = keyOf.get(i.company);
      if (k === undefined) keyOf.set(i.company, (k = companyKey(i.company)));
      let rep = repByKey.get(k);
      if (!rep) repByKey.set(k, (rep = { wd: i.company_wikidata, name: canonicalCompany(i.company) }));
      i.company_wikidata = rep.wd;
      i.company = rep.name;
      const id = hintCompanyId(i.company_wikidata);
      let c = companies.get(id);
      if (!c)
        companies.set(id, (c = { id, name: i.company, revenue: file.company_revenue_million_jpy?.[i.company_wikidata] ?? null, is_real_estate: realEstate.has(i.company_wikidata), cids: new Set(), byRole: new Map() }));
      c.cids.add(cid);
      let s = c.byRole.get(i.role);
      if (!s) c.byRole.set(i.role, (s = new Set()));
      s.add(cid);
    }
  }
  return { byCid, companies };
}

/** 過去の関係（終了日が今日より前）は「現在の関係」としては扱わない（施工は除く） */
function current(i: HintItem, today: string) {
  return isLastingRole(i.role) || !i.valid_to || i.valid_to >= today;
}

/** フィルター（企業別・ゼネコン）に該当する参考情報の建物（cid 集合）。通常時は null */
export function hintMatches(index: HintIndex, mode: MapMode, today: string, tenure?: Record<string, string> | null): Set<string> | null {
  if (mode.kind === "normal") return null;
  const out = new Set<string>();
  if (mode.kind === "tenure") {
    const ks = new Set(mode.kinds);
    if (tenure) for (const cid of index.byCid.keys()) if (tenureMatches(tenure[cid], ks)) out.add(cid);
    return out;
  }
  if (mode.kind === "reit") {
    for (const [cid, b] of index.byCid) if (b.items.some((i) => i.role === "owner" && isReitName(i.company) && current(i, today))) out.add(cid);
    return out;
  }
  if (!isHintCompanyId(mode.companyId)) return out;
  const roles: readonly Role[] | null = mode.kind === "gc" ? ["general_contractor"] : mode.roles;
  for (const [cid, b] of index.byCid) if (b.items.some((i) => hintItemMatches(i, mode.companyId, roles, today))) out.add(cid);
  return out;
}

/** 企業別フィルターで、この参考情報が該当するか（地図の強調と建物一覧で同じ判定を使う） */
export function hintItemMatches(i: HintItem, companyId: string, roles: readonly Role[] | null, today: string): boolean {
  return hintCompanyId(i.company_wikidata) === companyId && (!roles || roles.includes(i.role as Role)) && current(i, today);
}

/** フィルターチップ・検索用に Company 形へ変換（未検証であることを is_unverified で示す） */
export function hintCompaniesAsCompanies(index: HintIndex): (Company & { is_unverified: true; revenue: number | null; is_real_estate: boolean })[] {
  return [...index.companies.values()].map((c) => ({
    company_id: c.id,
    name: c.name,
    aliases: abbrOf(c.name) ? [abbrOf(c.name)!] : [], // 略称（JRE など）でも検索できるように
    official_website: null,
    display_color: null,
    company_category: c.byRole.has("general_contractor") ? ["general_contractor"] : [],
    record_status: "published",
    created_at: "",
    updated_at: "",
    is_unverified: true,
    revenue: c.revenue,
    is_real_estate: c.is_real_estate,
  }));
}

/** 参考情報の会社ごとの建物数（全役割）とゼネコン（施工）としての建物数 */
export function hintCounts(index: HintIndex) {
  const all = new Map<string, number>();
  const gc = new Map<string, number>();
  for (const c of index.companies.values()) {
    all.set(c.id, c.cids.size);
    const g = c.byRole.get("general_contractor");
    if (g) gc.set(c.id, g.size);
  }
  return { all, gc };
}

/** ピンに出す会社名（運営 > 管理 > 施工 > 所有 > 開発 > 設置者（公共施設）の順で1社） */
export function pinLabel(b: HintBuilding): { company: string; role_label: string } | null {
  for (const role of ["operator", "property_manager", "general_contractor", "owner", "developer"]) {
    const i = b.items.find((x) => x.role === role);
    if (i) return { company: i.company, role_label: i.role_label };
  }
  const est = b.items.find((x) => x.role === "other" && x.role_label === "設置者");
  return est ? { company: est.company, role_label: est.role_label } : null;
}

// ---- 推定の見分け ----
// 資料にその建物の名前で書いてある情報は印なし。位置だけ・名前の一部・同名の法人・ブランドから推したものだけ「推定」（2026-11-29 ユーザー決定）
const ESTIMATED = /位置だけ|からの推定|この建物と推定|自社ビルと推定|位置・階数・高さ(?:から|と|、)|位置・高さ・広さ|名前がなく|名前は不一致|近くの建物|名前の一部一致|同じ名前の法人|同名の法人|から推定|^推定|隣の建物|施設名の地点の位置|所在地の点を含む|@近接|^入居（/;
export function isEstimatedItem(i: Pick<HintItem, "source" | "flags">): boolean {
  return i.source === "brand" || i.source === "houjin" || (i.flags ?? []).some((f) => ESTIMATED.test(f));
}

/** 情報源の表示名。建物名のブランドなどからの推定は jawiki と同じ経路で入るので、ウィキペディアのURLがあるときだけ「ウィキペディア」と出す（2027-01-02） */
export function hintSourceLabel(i: Pick<HintItem, "source" | "reference_urls">): string {
  if (i.source === "jawiki" && !(i.reference_urls ?? []).some((u) => /wikipedia\.org/.test(u))) return "建物名などから推定";
  return { official_site: "公式サイト", jawiki: "ウィキペディア", osm: "OSM", brand: "建物名から推定", research: "個別調査", houjin: "同名法人から推定", wikidata: "Wikidata" }[i.source ?? "wikidata"];
}

// ---- 地域分割配信 ----
// 起動時は軽い索引（hints/index.json：会社・役割・建物の位置と名前だけ）を読み、
// 出典URL・注意書きなどの詳細は、建物を開いたときにその地域のファイル（hints/r/{地域}.json）だけを読む。

/** 地域キー（緯度・経度0.25度の格子。位置不明は "x"） */
export function hintRegion(lng: number | null, lat: number | null, cid?: string): string {
  if (lng == null || lat == null) {
    // 位置不明の建物は2万件を超え、1ファイルでは Cloudflare Pages の25MiB上限を超えるため、建物IDで4つに分ける（x0〜x3）
    if (!cid) return "x";
    let h = 0;
    for (let i = 0; i < cid.length; i++) h = (h * 31 + cid.charCodeAt(i)) >>> 0;
    return `x${h % 4}`;
  }
  return `${Math.floor(lat * 4)}_${Math.floor(lng * 4)}`;
}

/**
 * 詳細ファイル（hints/r/）の地域キー。混み合う地域（東京・大阪の都心）は、1ファイルが Cloudflare Pages の25MiB上限に近づくので、
 * 0.0625度の16個（_0〜_15）に分ける（2027-01-01 に4つから変更。都心の1つが24MBになったため）。索引の分割（ix/）と、名前・高層のファイルは、これまでの hintRegion のまま
 */
export const DENSE_DETAIL_CELLS: ReadonlySet<string> = new Set(["142_558", "142_559", "138_541", "138_542"]);
export function hintDetailRegion(lng: number | null, lat: number | null, cid?: string): string {
  const base = hintRegion(lng, lat, cid);
  if (lng == null || lat == null || !DENSE_DETAIL_CELLS.has(base)) return base;
  return `${base}_${(Math.floor(lat * 16) & 3) * 4 + (Math.floor(lng * 16) & 3)}`;
}

/** 索引の建物：[名前, WikidataID, 経度, 緯度, [[会社番号, 役割番号, 終了日|0, 情報源番号, 推定なら1], …]] */
export type HintIndexBuilding = [string, string, number | null, number | null, ([number, number, string | 0, number] | [number, number, string | 0, number, 1])[]];
export interface HintsIndexFile {
  generated_at: string;
  company_revenue_million_jpy?: Record<string, number>;
  company_real_estate?: string[];
  companies: [string, string][]; // [QID, 名前]
  roles: [string, string][]; // [役割, 表示名]
  sources: string[];
  buildings: Record<string, HintIndexBuilding>;
}
export interface HintsRegionFile {
  buildings: Record<string, HintBuilding>;
}

/** 公開データ生成用：全件を「索引」と「地域ごとの詳細」に分ける */
export function splitHints(file: HintsFile): { index: HintsIndexFile; regions: Map<string, HintsRegionFile> } {
  const companies: [string, string][] = [];
  const roles: [string, string][] = [];
  const sources: string[] = [];
  const ci = new Map<string, number>();
  const ri = new Map<string, number>();
  const si = new Map<string, number>();
  const idx = <K>(m: Map<K, number>, k: K, push: () => void) => {
    let n = m.get(k);
    if (n === undefined) {
      m.set(k, (n = m.size));
      push();
    }
    return n;
  };
  const buildings: Record<string, HintIndexBuilding> = {};
  const regions = new Map<string, HintsRegionFile>();
  for (const [cid, b] of Object.entries(file.buildings)) {
    const items = b.items.map((i) => {
      const c = idx(ci, i.company_wikidata, () => companies.push([i.company_wikidata, i.company]));
      const r = idx(ri, i.role, () => roles.push([i.role, i.role_label]));
      const s = idx(si, i.source ?? "wikidata", () => sources.push(i.source ?? "wikidata"));
      return (isEstimatedItem(i) ? [c, r, i.valid_to ?? 0, s, 1] : [c, r, i.valid_to ?? 0, s]) as [number, number, string | 0, number];
    });
    // 起動時に全件読む索引なので軽くする：Wikidata の番号は建物を開いたときの地域ファイルにだけ入れ、
    // 位置は小数5桁（約1m）に丸める
    const r5 = (n: number | null) => (n == null ? null : Math.round(n * 1e5) / 1e5);
    buildings[cid] = [b.building_label, "", r5(b.lng), r5(b.lat), items];
    const key = hintDetailRegion(b.lng, b.lat, cid);
    let reg = regions.get(key);
    if (!reg) regions.set(key, (reg = { buildings: {} }));
    reg.buildings[cid] = b;
  }
  return {
    index: { generated_at: file.generated_at, company_revenue_million_jpy: file.company_revenue_million_jpy, company_real_estate: file.company_real_estate, companies, roles, sources, buildings },
    regions,
  };
}

/** 索引の分割配信（起動を速くする）：辞書（会社・役割・情報源の表と地域の一覧）と、地域ごとの建物 */
export interface HintsDictFile extends Omit<HintsIndexFile, "buildings"> {
  /** 地域キー → 建物数（0.25度格子。位置不明は "x"） */
  regions: Record<string, number>;
  /** 入居（本店・支店・店舗）だけの地域ファイル（ix/t_<地域>.json）の地域キー → 建物数。入居以外を読み終えてから裏で読む（2026-12-17） */
  tenantRegions?: Record<string, number>;
}
/** 地域ファイル：建物と、その地域の建物が使う会社だけの表（会社番号 → [ID, 名前]）。辞書に全会社（約6MB）を入れると最初の表示が遅れるため、使う分を地域ごとに持つ */
export interface HintShard {
  buildings: Record<string, HintIndexBuilding>;
  companies?: Record<string, [string, string]>;
}
export function shardHintsIndex(ix: HintsIndexFile): { dict: HintsDictFile; shards: Map<string, HintShard> } {
  // 入居（役割 tenant：法人番号の本店・OSM の支店や店舗）は項目の約4割・会社の大半を占めるので、別の地域ファイル t_<地域> に分ける。
  // 画面は入居以外を先に読んで地図に反映し、入居はそのあと裏で読む（最初に読む量を減らす。2026-12-17）
  const tenantRole = ix.roles.findIndex((r) => r[0] === "tenant");
  const shards = new Map<string, HintShard>();
  const put = (key: string, cid: string, b: HintIndexBuilding) => {
    let sh = shards.get(key);
    if (!sh) shards.set(key, (sh = { buildings: {} }));
    sh.buildings[cid] = b;
    const used = (sh.companies ??= {});
    for (const it of b[4]) used[it[0]] = ix.companies[it[0]];
  };
  for (const [cid, b] of Object.entries(ix.buildings)) {
    const key = hintRegion(b[2], b[3], cid);
    const main = tenantRole < 0 ? b[4] : b[4].filter((it) => it[1] !== tenantRole);
    const ten = tenantRole < 0 ? [] : b[4].filter((it) => it[1] === tenantRole);
    if (main.length || !ten.length) put(key, cid, ten.length ? [b[0], b[1], b[2], b[3], main] : b);
    if (ten.length) put(`t_${key}`, cid, [b[0], b[1], b[2], b[3], ten]);
  }
  const { buildings: _omit, ...rest } = ix;
  void _omit;
  const count = (t: boolean) => Object.fromEntries([...shards].filter(([k]) => k.startsWith("t_") === t).map(([k, v]) => [t ? k.slice(2) : k, Object.keys(v.buildings).length]));
  return { dict: { ...rest, companies: [], regions: count(false), tenantRegions: count(true) }, shards };
}

/** アプリ用：索引を HintsFile 形に戻す（出典URL・注意書きは空。詳細は地域ファイルで補う） */
/** 空の配列は全件で共有する（約35万件の項目ごとに2つ作るとメモリが数十MB増える。中身は書き換えない） */
const NO_STR: string[] = Object.freeze([]) as unknown as string[];
export function expandHintsIndex(ix: HintsIndexFile): HintsFile {
  const buildings: Record<string, HintBuilding> = {};
  for (const cid in ix.buildings) buildings[cid] = expandHintBuilding(ix, ix.buildings[cid]);
  return { generated_at: ix.generated_at, company_revenue_million_jpy: ix.company_revenue_million_jpy, company_real_estate: ix.company_real_estate, buildings };
}
/** 1棟分を広げる。同じ元データなら前に広げたものを返す（データが届くたびに全国分を作り直すと画面が止まるため。2026-12-22） */
const expanded = new WeakMap<HintIndexBuilding, HintBuilding>();
export function expandHintBuilding(ix: Omit<HintsIndexFile, "buildings">, t: HintIndexBuilding): HintBuilding {
  const done = expanded.get(t);
  if (done) return done;
  const [label, wd, lng, lat, items] = t;
  const b: HintBuilding = {
    building_label: label,
    wikidata_item: wd,
    lng,
    lat,
    items: items.map(([c, r, to, s, est], n) => ({
      key: `${r}|${c}|${n}`, // 画面の並びの識別にしか使わない。長い文字列（約35万件分）を作るとメモリが増えるため、番号だけにする
      role: ix.roles[r][0],
      role_label: ix.roles[r][1],
      company: ix.companies[c][1],
      company_wikidata: ix.companies[c][0],
      valid_from: null,
      valid_to: to || null,
      reference_urls: NO_STR,
      flags: NO_STR,
      source: ix.sources[s] as HintItem["source"],
      estimated: est === 1,
    })),
  };
  expanded.set(t, b);
  return b;
}
