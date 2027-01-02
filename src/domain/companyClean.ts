/**
 * 企業名の候補に出る「怪しい名前」の判定と直し方（2026-12-09 利用者指示：「清水建設」と打つと
 * 「清水建設設計共同体」「清水建設飛島建設」「清水建設)」「清水建設など」「清水建設東京建築第三事業部」などが出る）
 *
 * 種類と直し方：
 *   jv        共同企業体・設計共同体・JV の連結名       → 構成会社に分け、各社を関係に入れる（JV名は注記）
 *   concat    2社以上が区切りなしでつながった名前       → 各社に分ける（全部が知っている会社のときだけ）
 *   etc       「など」「ほか」「等」付き                 → 外す
 *   bracket   括弧の欠け・余り                          → 欠けた括弧を取り除く
 *   dept      親会社＋部署・事業部・支店                 → 親会社に寄せる（親会社が知っている会社のときだけ）
 *   generic   親会社＋「設計」「施工」「共同体」などの語だけ → 親会社に寄せる
 *   junk      1文字・記号・数字だけ・「不明」など       → 候補から外す
 *   address   住所・番地が混じる                        → 候補から外す
 *   ok        そのまま
 * 管理者・利用者が直したデータ（「利用者の指摘で修正」）は呼び出し側で除外する
 */
import { isJvName, splitJv } from "./jv";

export type CleanKind = "jv" | "concat" | "etc" | "bracket" | "dept" | "generic" | "junk" | "address" | "ok";
export const KIND_LABEL: Record<CleanKind, string> = {
  jv: "共同企業体・設計共同体の連結名",
  concat: "2社以上が連結した名前",
  etc: "「など」「ほか」「等」付き",
  bracket: "括弧の欠け・余り",
  dept: "部署・事業部・支店付き",
  generic: "親会社＋「設計」「施工」などの語だけ",
  junk: "1文字・記号・数字だけ・不明",
  address: "住所・番地が混じる",
  ok: "問題なし",
};

export interface CleanResult {
  kind: CleanKind;
  /** 直した後の会社名（外すときは空） */
  names: string[];
}

const COMPANY_TAIL = /(?:建設|工務店|組|不動産|地所|電鉄|鉄道|銀行|商事|電機|重工|製作所|設計|事務所|土木|工業|開発|住宅|ホーム|ハウス)$/;
const GENERIC_TAIL = /^(?:設計|施工|設計施工|建築|建築設計|土木|工事|建設工事|共同体|設計共同体|など|ほか|他|等)$/;
const DEPT_TAIL = /^[\s　]*(?:[^\s　]{0,8}?)(?:第?[一二三四五六七八九十0-9０-９]+)?(?:事業部|事業本部|事業所|営業本部|営業部|営業所|本部|支店|支社|本社|(?:東京|大阪|名古屋|九州|関西|東北|北海道|横浜|広島)本店|出張所|設計部|技術部|工事部|建築部|開発部|統括部|統括|担当|部門|課)$/;

const strip = (s: string) => s.normalize("NFKC").replace(/株式会社|有限会社|\(株\)|\(有\)/g, "").replace(/\s+/g, "").trim();

/** 知っている会社名の集合（比較用に株式会社を外した形）。くずれた名前を除いた名前から作る */
export function buildKnown(names: Iterable<string>): Set<string> {
  const known = new Set<string>();
  for (const n of names) {
    const s = strip(n);
    if (s.length < 3 || isJvName(n)) continue;
    if (/[・、／/（）()]|など$|ほか$|等$|部$|課$|支店$|営業所$|(?:東京|大阪|名古屋|九州|関西|東北|北海道|横浜|広島)本店$/.test(s) && !/^[^（）()]+（[^（）()]+）$/.test(s)) continue;
    if (/\d{1,}[-−ー]\d|丁目|番地|〒/.test(s)) continue;
    known.add(s);
  }
  // 自分自身が連結名・部署付きなどで怪しいものは、親会社の候補から外す（二段目）
  const nextKnown = new Set<string>();
  for (const k of known) if (!isSuspectName(k) && !splitsByKnown(k, known)) nextKnown.add(k);
  return nextKnown;
}

/** k が、知っている会社2つ（または会社＋語・部署）に区切れるか */
function splitsByKnown(k: string, known: ReadonlySet<string>): boolean {
  for (let j = k.length - 1; j >= 3; j--) {
    const p = k.slice(0, j);
    if (!known.has(p) || !COMPANY_TAIL.test(p)) continue;
    const r = k.slice(j);
    if (GENERIC_TAIL.test(r) || DEPT_TAIL.test(r)) return true;
    if (r.length >= 4 && known.has(r) && /[一-龥]/.test(r) && COMPANY_TAIL.test(r)) return true;
  }
  return false;
}

function bracketBalance(s: string): number {
  let d = 0;
  for (const ch of s) {
    if (ch === "(" || ch === "（" || ch === "[" || ch === "【" || ch === "「") d++;
    else if (ch === ")" || ch === "）" || ch === "]" || ch === "】" || ch === "」") d--;
  }
  return d;
}

/** 欠けた括弧・余った括弧を外す（対になった括弧はそのまま） */
export function fixBrackets(name: string): string {
  const s = name.normalize("NFKC").trim();
  if (bracketBalance(s) === 0 && !/^[)\]】」]|[(\[【「]$/.test(s)) return name;
  // 閉じ括弧だけ余る：先頭側から対応のない閉じ括弧を外す／開き括弧だけ余る：その括弧以降を外す
  let out = "";
  const stack: number[] = [];
  const chars = [...s];
  const drop = new Set<number>();
  chars.forEach((ch, i) => {
    if (/[(\[【「（]/.test(ch)) stack.push(i);
    else if (/[)\]】」）]/.test(ch)) {
      if (stack.length) stack.pop();
      else drop.add(i);
    }
  });
  for (const i of stack) {
    if (i === 0) drop.add(0);
    else for (let k = i; k < chars.length; k++) drop.add(k);
  }
  chars.forEach((ch, i) => {
    if (!drop.has(i)) out += ch;
  });
  return out.trim();
}

/** 名前を点検する。known は buildKnown の結果 */
export function cleanCompany(name: string, known: ReadonlySet<string>, solid?: ReadonlySet<string>): CleanResult {
  // 何度も使われている名前（5件以上）は実在の会社として触らない（三菱地所設計など）
  if (solid?.has(strip(name)) && !isSuspectName(name)) return { kind: "ok", names: [name] };
  const raw = name.normalize("NFKC").trim();
  const s = strip(raw);
  // 無意味
  if (!s || /^[\d\s\-ー・.,_/\\()（）\[\]【】*＊?？!！…。、]+$/.test(s) || /^(不明|未定|なし|無し|ー|－|—|その他|他|ほか|など|都市|都市設計事務所|都市建築設計事務所|東京工事|N\/A|NA|n\/a|null|undefined)$/i.test(s)) return { kind: "junk", names: [] };
  if (/〒|\d+丁目|\d+番地|\d+-\d+-\d+|[都道府県].{1,6}[市区町村].{1,8}\d+-\d+/.test(raw)) return { kind: "address", names: [] };
  // 共同企業体・設計共同体
  const jvTailExt = /(?:共同企業体|共同事業体|設計共同体|共同体|ジョイントベンチャー|JV)$/i;
  if (jvTailExt.test(s.replace(/[（(][^）)]*[）)]$/, ""))) {
    const parts = splitJv(raw.replace(/設計共同体$|共同体$/, "共同企業体"), known);
    // 構成会社の名前が全部「知っている会社」のときだけ分ける（「菊竹」「久米」のような略称は新しい候補にしない）
    return parts && parts.every((p) => known.has(p) && p.length >= 3 && !/^(?:グループ|共同体|協会|組合)$/.test(p)) ? { kind: "jv", names: parts } : { kind: "jv", names: [] };
  }
  // 括弧
  if (bracketBalance(s) !== 0 || /^[)\]】」]|[(\[【「]$/.test(s)) {
    const f = fixBrackets(raw);
    const r = cleanCompany(f, known);
    return r.kind === "ok" ? { kind: "bracket", names: [f] } : r.names.length || r.kind === "junk" ? { kind: r.kind, names: r.names } : { kind: "bracket", names: [f] };
  }
  // など・ほか・等
  const em = /^(.{2,}?)(?:など|ほか|他|等|その他)$/.exec(s);
  if (em && !/^(その他|その他.*)$/.test(s)) return { kind: "etc", names: [em[1]] };
  if (known.has(s)) return { kind: "ok", names: [raw] };
  // 親会社＋語／部署／別の会社（区切りなしの連結）
  for (let j = s.length - 1; j >= 3; j--) {
    const p = s.slice(0, j);
    if (!known.has(p)) continue;
    const r = s.slice(j);
    if (!COMPANY_TAIL.test(p) && !(p === "フジタ" && DEPT_TAIL.test(s.slice(j)))) continue;
    if (GENERIC_TAIL.test(r) && (/^(?:設計|施工|設計施工|建築|建築設計|土木|工事|建設工事)$/.test(r) ? /(?:建設|組|工務店)$/.test(p) : true)) return { kind: "generic", names: [p] };
    if (DEPT_TAIL.test(r)) return { kind: "dept", names: [p] };
    if (r.length >= 4 && known.has(r) && /[一-龥]/.test(r) && COMPANY_TAIL.test(r)) return { kind: "concat", names: [p, r] };
  }
  return { kind: "ok", names: [raw] };
}

/** 連結名の判定に使う会社の語尾（ホーム・ハウス・事務所・コンサルタントは社名の一部にも多いので入れない） */
const JOINED_TAIL = /(?:建設|不動産|設計|地所|商事|物産|銀行|電鉄|鉄道|鐵道|地下鉄|リース|ガス|電力|生命|工務店|開発|興業|産業|信託|土地建物|組|工業|住宅管理|コミュニティ|レジデンシャル|競馬会|[^公園]{2,}[都道府県市町村])$/;
/** 語尾では分からないが、それだけで1社の名前（「大京・相鉄不動産」「三菱地所・丸紅」などの連結を見分ける。2026-12-17） */
const JOINED_SOLO = /^(?:大京|丸紅|丸井|三越|鹿島|清水|熊谷|大林|竹中|東急|佐藤秀|丸増|長谷工コーポレーション|トヨタホーム|慶應義塾)$/;

/**
 * 名前だけで分かる怪しさ（画面の候補から下げる・隠す用。会社の一覧は要らない）
 * 共同体・企業体、2社連結の目印（建設・設計・工務店・組が2回）、など・ほか、括弧の欠け、事業部・支店付き、記号だけ
 */
export function isSuspectName(name: string): boolean {
  const s = strip(name);
  if (!s || /^[d-ー・.,_/\()（）[]【】*＊?？!！…。、]+$/.test(s)) return true;
  if (/共同体|企業体|共同事業|ジョイントベンチャー|JV$/i.test(s)) return true;
  if (/(?:など|ほか|等|その他)$/.test(s)) return true;
  if (bracketBalance(s) !== 0) return true;
  if ((s.replace(/建設省|建設局|建設設計/g, "").match(/建設|設計|工務店|組(?![合織])/g) ?? []).length >= 2) return true;
  if (/(?:事業部|事業本部|営業部|営業所|支店|支社|出張所)$/.test(s)) return true;
  // ウィキペディア由来のゴミ（HTMLコメント・画像名・ファイル名）
  if (/<!--|-->|\.(?:svg|png|jpg)|^(?:File|ファイル):/i.test(name)) return true;
  // 複数の会社を区切りでつないだもの（三菱地所・日本生命保険・丸ノ内ホテル・中央不動産 など。区切りの前後が、どれも会社の語尾で終わる2つ以上）
  if (/[、,，・･]/.test(s)) {
    const parts = s.split(/[、,，・･]/).map((p) => p.replace(/^[^:：]*[:：]/, "").replace(/[）)]$/, "").trim()).filter((p) => p.length >= 3 || JOINED_SOLO.test(p));
    if (parts.length >= 2 && parts.filter((p) => JOINED_TAIL.test(p) || JOINED_SOLO.test(p)).length >= 2) return true;
  }
  if (/〒|番地|d+-d+/.test(s)) return true;
  return false;
}

/** 統計用：種類だけ（known は会社名の一覧から buildKnown で作る） */
let _known: Set<string> | null = null;
export function setKnownForAudit(k: Set<string>) {
  _known = k;
}
let _solid: Set<string> | undefined;
export function setSolidForAudit(s: Set<string>) {
  _solid = s;
}
export function classifyCompanyName(name: string): CleanResult {
  return cleanCompany(name, _known ?? new Set(), _solid);
}

/** 会社名の前に付いて残る、資料の見出し */
const LABEL =
  "(?:原発注者|元発注者|発注者|建築主|事業主体|事業主|事業者|施行者|特定建築者|設置者|幹事社|代表企業|管理受託者|指定管理|管理|基本設計|実施設計|構造設計|設計|監理|監修|意匠|構造|設備|衛生|家具|棟梁|改修時|運動施設等|公園施設|広場|公民館|アートライブラリー|アートスペース|[A-Z]館(?:と[^\\s:]{2,8}棟)?)";
const LABEL_HEAD = new RegExp(`^${LABEL}:`);
const LABEL_ANY = new RegExp(`(?:原|元)?${LABEL}:`);

/** 会社名のうしろに付いた役職と個人名を外す（「大垣市長○○」→大垣市、「国立大学法人△△大学長○○」→大学。個人の名前は載せない。2027-01-03）。なければ null */
export function stripTitle(name: string): string | null {
  const s = name.normalize("NFKC").trim();
  if (!/会社|法人|組合|学校|事務所|有限|協会|地区|自治/.test(s)) {
    const m = s.match(/^(?:.{2,4}県 )?(\S{1,12}?[都道府県市区町村]) ?(?:\1)?(?:知事|[市区町村]?長)(?: ?[\u4e00-\u9fff々ぁ-ん]{1,4} ?[\u4e00-\u9fff々ぁ-ん]{1,4}様?)?$/);
    if (m && !/[町村市]$/.test(s)) return m[1];
  }
  const t = s
    .replace(/^(.*共済組合).*?(?:本部長|支部長).*$|^(.*株式会社.*?)シニアフェロー.*$/, "$1$2")
    .replace(/^((?:国立|公立)大学法人.{2,14}?(?:大学|機構))(?:理事長|学長|機構長|長)(?!岡|崎|野|浜).*$/, "$1")
    .replace(/\s*(?:常務|専務|上席|代表)?執行役(?:員|社長)?(?:\s*[\u4e00-\u9fff々ぁ-んァ-ン\s]{2,12})?$/, "");
  return t !== s && t.length >= 2 ? t : null;
}

/** 工事の名前（建物・計画の名前＋新築工事・建設工事） */
const WORK_NAME = /(?:新築工事(?:建設|JV|共同企業体)?|(?:ビル|タワー|センター|パーク|プロジェクト|計画|棟)建設工事(?:JV|共同企業体)?)$/;

/**
 * 「発注者:◯◯」などの見出しを外した会社名（2026-12-30）。「原発注者:小学館発注者:小学館不動産」は2社に分ける。
 * 見出しだけ・URL・画像名・営業時間で会社名がないものは []。直すところがなければ null
 */
export function stripLabels(name: string): string[] | null {
  const s = name.normalize("NFKC").trim();
  if (/^https?:|^(?:File|ファイル):|^(?:[A-Z][a-z]-?)*\s*\d{1,2}:\d{2}-/.test(s) || new RegExp(`^(?:所有権|${LABEL}):$`).test(s)) return [];
  // ウィキペディアの記入例のコメントの切れ端（「私立の場合は学校法人名 -->」）。後ろに名前があればそれだけ残す（2026-12-31）
  if (/-->/.test(s)) return [s.replace(/^.*-->\s*/, "").trim()].filter(Boolean);
  if (/^:\S/.test(s)) return [s.slice(1).trim()];
  // 投資法人の開示の表で、となりの欄がくっついたもの（「竹中工務店九州支店稼働率100.0%」「○○敷金・保証金-」）
  const cut = s.replace(/(?:稼働率\s*[\d.]+\s*%|敷金・保証金.*|<!--.*)$/, "").trim();
  if (cut && cut !== s) return [cut];
  // 会社ではなく工事の名前（「帝国ホテル本館新築工事」）。会社名＋「建設工事」（「フジタ建設工事」）は会社だけ残す（2027-01-03）
  if (WORK_NAME.test(s)) return [];
  const work = s.match(/^(.{2,12}?)建設工事$/);
  if (work) return [work[1]];
  if (/^原?発注者=/.test(s)) return [s.replace(/^原?発注者=/, "").trim()].filter(Boolean);
  const body = stripTitle(s);
  if (body) return [body];
  if (!LABEL_HEAD.test(s) || /\n/.test(s)) return null;
  return [...new Set(s.split(LABEL_ANY).map((p) => p.trim()).filter(Boolean))];
}
