/**
 * 会社名の後ろに付ける補足（海外企業は国名、大手グループの系列会社はグループ名）
 *   例：SCJ One (S) Pte. Ltd.（シンガポール・SC Capital Partners系）／大京（オリックス系）
 *
 * - 出典のあるもの（data/curated/company-notes.json）と、REIT の運用会社の最大株主から作るものだけ
 * - 社名にもうグループ名が入っている場合（例：野村不動産マスターファンド投資法人）は付けない
 */
import abbrFile from "../../data/curated/company-abbr.json";
import type { ReitSponsorsFile } from "./reitSponsors";

export interface CompanyNote {
  country?: string;
  group?: string;
  sources: string[];
  /** 自動で作った場合の根拠（例：資産運用会社の最大株主） */
  derived_from?: string;
}
export interface CompanyNotesFile {
  companies: Record<string, CompanyNote & { aliases?: string[]; checked_at?: string }>;
}

/** 照合用に社名をそろえる（法人格・空白・全角半角の違いを無視） */
export function normalizeCompany(name: string): string {
  return name
    .normalize("NFKC")
    .replace(/株式会社|有限会社|合同会社|相互会社|\(株\)|（株）/g, "")
    .replace(/[\s・･]/g, "")
    .toLowerCase();
}

/** 「三井不動産株式会社」→「三井不動産」、「野村不動産ホールディングス株式会社」→「野村不動産」 */
export function shortCompany(name: string): string {
  return name
    .replace(/株式会社|相互会社/g, "")
    .replace(/ホールディングス$/, "")
    .trim();
}

/** 会社の略称（例：ジャパンリアルエステイト投資法人 → JRE）。表は data/curated/company-abbr.json。社名にもう入っているもの（例：KDX）は出さない */
let abbrIdx: Map<string, string> | null = null;
export function abbrOf(name: string): string | null {
  abbrIdx ??= new Map(Object.entries(abbrFile.companies).map(([n, a]) => [normalizeCompany(n), a.abbr]));
  const key = normalizeCompany(name);
  const abbr = abbrIdx.get(key);
  return abbr && !key.includes(normalizeCompany(abbr)) ? abbr : null;
}

/** 表示用の補足文字列（括弧つき）。付けるものがなければ空文字 */
export function formatNote(note: CompanyNote | undefined, name?: string): string {
  if (!note) return "";
  let group = note.group;
  // 社名にグループ名がもう入っていれば、グループ名は重ねない
  if (group && name) {
    // 「大和ハウス工業系」と「大和ハウスリート」のように、業種の語尾（工業・不動産など）を除いた部分で比べる
    const base = normalizeCompany(group.replace(/系.*$/, "")).replace(/(工業|商事|不動産|ホールディングス|電気鉄道|電鉄)$/, "");
    if (base.length >= 2 && normalizeCompany(name).includes(base)) group = undefined;
  }
  const parts = [note.country, group].filter(Boolean);
  return parts.length ? `（${parts.join("・")}）` : "";
}

/** 名前（正規化済み）→ 補足 の索引を作る。curated と、REIT の最大株主からの自動分を合わせる */
export function buildNoteIndex(curated: CompanyNotesFile | null, sponsors: ReitSponsorsFile | null): Map<string, CompanyNote> {
  const idx = new Map<string, CompanyNote>();
  for (const [name, n] of Object.entries(curated?.companies ?? {})) {
    const note: CompanyNote = { country: n.country, group: n.group, sources: n.sources };
    for (const k of [name, ...(n.aliases ?? [])]) idx.set(normalizeCompany(k), note);
  }
  for (const [reit, s] of Object.entries(sponsors?.reits ?? {})) {
    // 比率の記載がない株主は「〇〇系」の判断に使わない
    const top = s.shareholders.filter((h): h is { name: string; pct: number } => h.pct !== null).sort((a, b) => b.pct - a.pct)[0];
    if (!top || top.pct < 33) continue; // 最大株主が3分の1未満なら「〇〇系」とは言わない
    const topNote = idx.get(normalizeCompany(top.name));
    // 最大株主が持株会社・海外の受け皿会社なら、その先のグループを使う（例：ＫＪＲＭホールディングス → KKR系）
    const note: CompanyNote = topNote?.country
      ? { country: topNote.country, group: topNote.group, sources: [s.source_url, ...topNote.sources], derived_from: `${s.asset_manager}の最大株主 ${top.name}（${top.pct}%）` }
      : { group: `${shortCompany(top.name)}系`, sources: [s.source_url], derived_from: `${s.asset_manager}の最大株主 ${top.name}（${top.pct}%）` };
    for (const k of [reit, s.asset_manager]) if (!idx.has(normalizeCompany(k))) idx.set(normalizeCompany(k), note);
  }
  return idx;
}

/** 会社名＋略称・補足（例：「ジャパンリアルエステイト投資法人（JRE・三菱地所系）」）。どちらもなければ社名のまま */
export function withNote(idx: Map<string, CompanyNote>, name: string): string {
  const abbr = abbrOf(name);
  const note = formatNote(idx.get(normalizeCompany(name)), name);
  if (!abbr) return name + note;
  return `${name}（${[abbr, note.slice(1, -1)].filter(Boolean).join("・")}）`;
}
