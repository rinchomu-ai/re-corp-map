/**
 * 建物全体を会社の色で塗る（参考情報＝未検証の企業関係から）
 *
 * - 大手5社（三菱地所・三井不動産・住友不動産・東急不動産・野村不動産）と準大手3社（東京建物・森トラスト・ヒューリック）、そのグループは会社ごとの色、
 *   それ以外の会社が関わる建物はピンクに統一する（2026-11-08 ユーザー決定、2026-11-15 グレーからピンクに変更）
 * - 色は各社の公式ロゴに使われている色から選んだ（詳しくは MAJOR_COMPANIES の説明）
 * - どの会社で塗るかは「所有者 → 開発・建築主 → 運営」の順に見る（施工会社では塗らない）
 */
import type { HintBuilding } from "./hints";

export interface MajorCompany {
  key: string;
  name: string;
  /** 会社名（グループ会社・REIT 等を含む）の判定 */
  match: RegExp;
  color: string;
}

/**
 * 色は各社の公式サイトのロゴ画像（2026-11-15 取得）に使われている色から選んだ（2026-11-15 ユーザー決定）。
 * ロゴに複数の色がある会社は、ほかの会社と見分けやすい色を選んでいる（三井不動産は青、野村不動産は紫）。
 * 森ビルのロゴは灰色だが、情報なしの薄い灰色と見分けられるよう濃くしている。
 * JRグループは各社でロゴの色が違い、グループ共通の色がないため、ほかと重ならない茶色にしている（ロゴの色ではない）。
 * ロゴの色がほかの会社と近い場合は、知名度の高い会社にロゴの色を残し、もう一方は空いている見分けやすい色にした
 * （森トラスト→橙、東京建物→赤紫。2026-11-15 ユーザー決定）。
 */
export const MAJOR_COMPANIES: MajorCompany[] = [
  { key: "mec", name: "三菱地所", match: /^三菱地所/, color: "#d80008" },
  { key: "mitsui", name: "三井不動産", match: /^三井不動産/, color: "#004098" },
  { key: "sumitomo", name: "住友不動産", match: /^住友不動産/, color: "#f8e000" },
  // 東急不動産はロゴの緑より濃くした（自治体のオリーブ・財団の青緑と見分けやすくするため。2026-11-24 ユーザー決定）
  // 東急不動産ホールディングスのグループ会社（東急リバブル・東急住宅リース・東急リゾーツ&ステイ・東急コミュニティー）も含む
  { key: "tokyu", name: "東急不動産", match: /^(東急不動産|東急リバブル|東急住宅リース|東急リゾーツ|東急コミュニ)/, color: "#1f7a2e" },
  // 東急株式会社（旧・東京急行電鉄。鉄道・渋谷の開発）とそのグループは東急不動産と別会社なので分ける（2026-11-24 ユーザー決定）。
  // 東急百貨店・東急文化村・東急ホテルズ・東急リアル・エステート投資法人などを含む。東急建設・東急設計コンサルタントは施工・設計なので色の判定に使わない。
  // 色は東急不動産の濃い緑と同じ系統の薄い緑にして「同じ東急」とわかるようにした（2026-11-24 ユーザー決定）。
  // 東急のロゴの赤は三菱地所と重なるため使わない
  { key: "tokyu-rail", name: "東急電鉄系", match: /^(東京急行電鉄|東急(?!不動産|リバブル|住宅リース|リゾーツ|コミュニ|建設|設計))/, color: "#66bb6a" },
  { key: "nomura", name: "野村不動産", match: /^野村不動産/, color: "#610f7a" },
  { key: "mori", name: "森ビル", match: /^森ビル/, color: "#6b6d6e" },
  // 準大手3社（東京駅周辺に建物が多い。2026-11-08 ユーザー決定で追加）
  { key: "tatemono", name: "東京建物", match: /^東京建物/, color: "#c71585" },
  { key: "moritrust", name: "森トラスト", match: /^森トラスト/, color: "#f39800" },
  { key: "hulic", name: "ヒューリック", match: /^ヒューリック/, color: "#01b4cd" },
  // JRグループ（JR各社とそのグループ会社を1色にまとめる。2026-11-15 ユーザー決定）
  { key: "jr", name: "JRグループ", match: /^(JR|ジェイアール)|旅客鉄道$/, color: "#8b5a2b" },
  // 公共（2026-11-20 ユーザー決定）：都道府県・市区町村が所有（設置）する建物、財団法人・社団法人系が関わる建物をそれぞれ1色にまとめる。
  // 色は既存の会社色と見分けやすいよう、自治体はくすんだ赤土色、財団・社団は薄紫にした。都道府県と市区町村は1色にまとめる（2026-11-20 ユーザー指摘で変更）。
  // 自治体は最初は明るい青だったが、三井不動産の青と紛らわしいためオリーブにし、さらに東急の緑2色と紛らわしいため、
  // 一度コーラルにしたが森トラストの橙とそっくりなため、くすんだ赤土色にした。自治体の建物は全国に5万棟以上と桁違いに多いので、
  // 会社の鮮やかな色より控えめにして、地方の地図が自治体の色で埋まらないようにしている（2026-11-24 ユーザー決定）
  // 所有→設置者→開発→運営の順で見るので、市が所有し財団が運営する建物（例：市立ホールの指定管理）は市の色になる
  // 名前が「区」「村」で終わるだけの団体（土地改良区・修道会の管区・社会福祉法人○○村 など）は自治体に含めない（2026-11-24 ユーザー指摘で修正）
  // 国の機関・独立行政法人（住宅金融支援機構など）・国立大学法人も自治体と同じ色にする（2026-12-15 ユーザー指示）。UR（都市再生機構）・住宅供給公社は別扱いのまま
  { key: "gov", name: "自治体・国の機関", match: /^(?!.*(法人|管区|改良区|地区|学区|教区))(東京都|北海道|京都府|大阪府|[^\s]{2,3}県|[^\s]{1,8}?(市|区|町|村))$|^(?!.*(都市再生機構|都市基盤整備公団|住宅供給公社))(独立行政法人|地方独立行政法人|国立研究開発法人|国立大学法人|公立大学法人)|^(国|日本国)$|^[^\s]{2,6}(省|庁)$|^[^\s]{1,6}(地方整備局|地方航空局|財務局|運輸局)$/, color: "#c08870" },
  { key: "zaidan", name: "財団・社団法人系", match: /^(公益|一般)?(財団|社団)法人/, color: "#9f86e8" },
  // 財団・社団は最初は青緑だったが、ヒューリックの水色と近いため薄紫に変えた（2026-11-24 ユーザー決定。ミントグリーンは東急電鉄系に回した）
];
/** 色を決めた会社以外の会社が関わる建物（情報なしの薄いグレーと見分けやすいピンク。2026-11-15 ユーザー決定） */
export const OTHER_COMPANY_COLOR = "#e98bb0";

/** 今はもう無い役所（民営化・再編の前の名前） */
const OLD_MINISTRY = /^(逓信省|郵政省|電気通信省|鉄道省|運輸通信省|大蔵省|内務省)$/;

const ROLE_ORDER = ["owner", "developer", "operator"] as const;

const norm = (s: string) => s.normalize("NFKC").replace(/^株式会社|株式会社$|\s/g, "");

/** 子会社 → 親会社（大手）の対応表（public/data/parent-companies.json。scripts/parent-companies.ts が作る）。親会社に色があれば、子会社も親会社の色で塗る */
let PARENTS = new Map<string, string>();
export function setParentCompanies(table: Record<string, string> | null | undefined) {
  PARENTS = new Map(Object.entries(table ?? {}).map(([c, p]) => [norm(c), p]));
}

export function majorOf(company: string): MajorCompany | null {
  const n = norm(company);
  const own = MAJOR_COMPANIES.find((m) => m.match.test(n));
  if (own) return own;
  const parent = PARENTS.get(n);
  return parent ? (MAJOR_COMPANIES.find((m) => m.name === parent) ?? null) : null;
}

/**
 * ゼネコンタブで使う、施工会社の色（スーパーゼネコン5社と、施工棟数の多い大手。2026-11-15 ユーザー決定）
 * 各社の公式サイトのロゴ画像（2026-11-15 取得）に使われている色から選んだ。ロゴに複数の色がある会社は、
 * ほかの会社と見分けやすい色を選んでいる（例：大成建設はロゴの橙、戸田建設はロゴの水色）。
 * 前田建設工業だけは公式サイトでロゴの色を確認できなかったため、仮の色（黄）にしている。
 * 大林組は清水建設の青と近いため、自社ロゴのもう1色の緑にした。ロゴの色がほかと近い長谷工・三井住友建設は、
 * 知名度の高い会社を優先し、空いている見分けやすい色（紫・茶）にした（2026-11-15 ユーザー決定）。
 */
export const MAJOR_GCS: MajorCompany[] = [
  { key: "kajima", name: "鹿島建設", match: /^鹿島建設/, color: "#e6002d" },
  { key: "obayashi", name: "大林組", match: /^大林組/, color: "#009e41" },
  { key: "taisei", name: "大成建設", match: /^大成建設/, color: "#ed6d46" },
  { key: "shimizu", name: "清水建設", match: /^清水建設/, color: "#005eac" },
  { key: "takenaka", name: "竹中工務店", match: /^竹中工務店/, color: "#861c3c" },
  { key: "haseko", name: "長谷工コーポレーション", match: /^長谷工コーポレーション/, color: "#7b3fbf" },
  { key: "toda", name: "戸田建設", match: /^戸田建設/, color: "#1bb8ce" },
  { key: "smcon", name: "アルソシア建設（旧：三井住友建設）", match: /^(三井住友建設|アルソシア建設)/, color: "#8b5a2b" },
  { key: "maeda", name: "前田建設工業", match: /^前田建設工業/, color: "#f2b800" },
];

export function majorGcOf(company: string): MajorCompany | null {
  const n = norm(company);
  return MAJOR_GCS.find((m) => m.match.test(n)) ?? null;
}

/** ゼネコンタブでの建物の色（大手ゼネコンの色／その他の施工会社はピンク／施工会社の情報がなければ null）。共同企業体は先に載っている大手の色 */
export function buildingGcColor(b: HintBuilding): { color: string; company: string; major: MajorCompany | null } | null {
  const items = b.items.filter((i) => i.role === "general_contractor");
  for (const i of items) {
    const major = majorGcOf(i.company);
    if (major) return { color: major.color, company: major.name, major };
  }
  return items.length ? { color: OTHER_COMPANY_COLOR, company: items[0].company, major: null } : null;
}

/** 建物の色（大手5社の色／その他の会社はピンク／所有・開発・運営の情報がなければ null） */
/** 運営者がこの数以上載っている建物は、テナントの集まりとみなす */
const TENANT_LIKE_OPERATORS = 5;
/** テナントとして入っているだけのことが多い、公共系の色 */
const PUBLIC_KEYS = new Set(["gov", "zaidan"]);

/**
 * REIT の「何系か」（例：「三井不動産系」「三井不動産・伊藤忠商事系」）から、色を決めた会社を探す（2026-12-02 ユーザー指示
 * 「REITでも不動産会社と同じ色で」）。最初に見つかった会社の色。見つからなければ null
 */
/** 「何系か」の短い呼び方 → 色を決めた会社の名前 */
const GROUP_ALIASES: Record<string, string> = { 三井: "三井不動産" };

export function sponsorMajor(group: string | null | undefined): MajorCompany | null {
  if (!group) return null;
  for (const part of group.split(/[・、]/)) {
    const base = part.replace(/[（(].*$/, "").replace(/系.*$/, "").trim();
    // 「三井系」は三井不動産の色（2026-12-03 ユーザー指示：KDX不動産投資法人を三井系として青で）
    const m = majorOf(GROUP_ALIASES[base] ?? base);
    if (m) return m;
  }
  return null;
}

/** 名前が投資法人（REIT）か */
const isReit = (name: string) => name.includes("投資法人");

/**
 * 会社1社の色（会社を選んだときの地図の色と、会社の列の丸印。2026-12-03 ユーザー指摘「野村不動産系が紫でなくオレンジ」）。
 * 不動産会社・REIT はグループの色（REIT は名前か何系か）、gc なら大手ゼネコンの色。色を決めた会社でなければ null
 */
export function companyMajorColor(name: string, reitGroup?: (name: string) => string | null | undefined, gc = false): string | null {
  if (gc) return majorGcOf(name)?.color ?? null;
  return (majorOf(name) ?? (reitGroup && isReit(name) ? sponsorMajor(reitGroup(name)) : null))?.color ?? null;
}

/**
 * reitGroup：REIT 名からその「何系か」を返す関数（会社名の補足から）。REIT の所有する建物は、REIT 名に会社名がなくても
 * スポンサーの会社の色で塗る（例：日本ビルファンド投資法人 → 三井不動産系 → 三井不動産の色）
 */
export function buildingCompanyColor(b: HintBuilding, reitGroup?: (name: string) => string | null | undefined): { color: string; company: string; major: MajorCompany | null } | null {
  // 公共施設の「設置者」（role=other）は所有者の次に見る（所有者とは別の関係として持つ）
  // 持ち主が分かっている建物は、もう無い役所が昔の建築主でも国の色にしない（例：JPタワー。持ち主は日本郵便で、
  // 「逓信省」は1931年の旧局舎の建築主。2026-12-22 利用者の指摘「国マークをつけなくてもピンク」）
  const owner = b.items.find((i) => i.role === "owner");
  for (const role of ["owner", "establisher", "developer", "operator"] as const) {
    const items = b.items.filter((i) => (role === "establisher" ? i.role === "other" && i.role_label === "設置者" : i.role === role));
    // 運営者が多い建物（商業ビルのテナントなど）では、自治体・財団・社団はテナントとして入っているだけのことが多いので色の判定に使わない
    // （例：GINZA SIX の観世会、ゲートシティ大崎の区の施設。2026-11-24 ユーザー指摘）
    const tenantLike = role === "operator" && items.length >= TENANT_LIKE_OPERATORS;
    const major = items
      .map((i) => majorOf(i.company) ?? (reitGroup && isReit(i.company) ? sponsorMajor(reitGroup(i.company)) : null))
      .find((m) => m && !(tenantLike && PUBLIC_KEYS.has(m.key)));
    if (major?.key === "gov" && role === "developer" && owner && items.some((i) => OLD_MINISTRY.test(norm(i.company)))) return { color: OTHER_COMPANY_COLOR, company: owner.company, major: null };
    if (major) return { color: major.color, company: major.name, major };
  }
  const any = b.items.find((i) => (ROLE_ORDER as readonly string[]).includes(i.role) || (i.role === "other" && i.role_label === "設置者"));
  return any ? { color: OTHER_COMPANY_COLOR, company: any.company, major: null } : null;
}

/** REIT タブでの建物の色：所有している REIT のスポンサー（何系か）の会社の色。大手の色がなければピンク、REIT の所有がなければ null */
export function buildingReitColor(b: HintBuilding, reitGroup: (name: string) => string | null | undefined): { color: string; company: string; major: MajorCompany | null } | null {
  const owners = b.items.filter((i) => i.role === "owner" && isReit(i.company));
  for (const o of owners) {
    const major = majorOf(o.company) ?? sponsorMajor(reitGroup(o.company));
    if (major) return { color: major.color, company: major.name, major };
  }
  return owners.length ? { color: OTHER_COMPANY_COLOR, company: owners[0].company, major: null } : null;
}
