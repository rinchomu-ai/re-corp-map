/**
 * 会社名の書き方違いをまとめる（2026-11-30 ユーザー指示：同じ会社・支店は統合。名前が似ていても別の会社はそのまま）
 * - 終わりの「地名＋（建築・土木）＋支店／支社／本店／本社／営業所／出張所」を外す（例：鹿島建設東京建築支店 → 鹿島建設、日建設計東京本社 → 日建設計）
 *   地名は都道府県・主な都市・地方の名前だけ（「鴻池組大阪本店」の「組」まで削らないように、任意の漢字は外さない）
 * - 「株式会社」「（株）」などと、全角・半角・空白の違いをそろえる
 * - JR の略称は正式な名前に寄せる（JR東日本 → 東日本旅客鉄道）
 * - 「建築設計事務所」「警察本部」などは名前の一部なので外さない。子会社（日建設計シビルなど）は別の会社のまま
 */

const PREFS =
  "北海道|青森|岩手|宮城|秋田|山形|福島|茨城|栃木|群馬|埼玉|千葉|東京|神奈川|新潟|富山|石川|福井|山梨|長野|岐阜|静岡|愛知|三重|滋賀|京都|大阪|兵庫|奈良|和歌山|鳥取|島根|岡山|広島|山口|徳島|香川|愛媛|高知|福岡|佐賀|長崎|熊本|大分|宮崎|鹿児島|沖縄";
const CITIES = "札幌|仙台|横浜|川崎|名古屋|神戸|北九州|八王子|千葉|さいたま|新潟|浜松|堺|高松|松山|金沢|那覇|盛岡|立川|多摩|水戸|宇都宮|前橋|甲府|津|大津|奈良|岐阜|静岡|富山|福井|長野|鳥取|松江|山口|徳島|高知|佐賀|熊本|大分|宮崎|鹿児島";
const AREAS = "関東|関西|中部|東海|北陸|東北|中国|四国|九州|北関東|首都圏|東日本|西日本|近畿|信越|甲信越|北日本|首都|横浜|東関東|西関東";
const BRANCH = new RegExp(`[\\s　]*(?:(?:${PREFS})(?:都|道|府|県)?|${CITIES}|${AREAS})(?:建築|土木|建設|事業)?(?:支店|支社|本店|本社|営業所|出張所)$`);

const ALIASES: [RegExp, string][] = [
  // 2026-12-03 利用者指示：三井住友建設はアルソシア建設に社名変更。どちらの書き方もこの名前にそろえる
  [/^(三井住友建設|アルソシア建設)([(（]旧[:：]?三井住友建設[)）])?$/, "アルソシア建設（旧：三井住友建設）"],
  [/^JR東日本$/, "東日本旅客鉄道"],
  [/^JR西日本$/, "西日本旅客鉄道"],
  [/^JR東海$/, "東海旅客鉄道"],
  [/^JR九州$/, "九州旅客鉄道"],
  [/^JR北海道$/, "北海道旅客鉄道"],
  [/^JR四国$/, "四国旅客鉄道"],
  [/^JR貨物$/, "日本貨物鉄道"],
  // ブランド名・書き方違いも運営会社の名前に（2026-12-30）
  [/^セブン[-‐－ー]?イレブン(?:[・･]?ジャパン)?(?:\(セブン&アイ\))?$/, "セブン-イレブン・ジャパン"],
];

/**
 * 同じ会社・同じグループとしてまとめる表（2026-11-30。data/company-merge/merged_company_consolidated_oneline_arrays.json から scripts/company-merge-build.ts で作る。2026-12-03 利用者がまとめ直した版）
 * 例：東急コミュニテイー → 東急コミュニティー、北九州市港湾局 → 北九州市、野村不動産パートナーズ → 野村不動産
 */
import VARIANTS from "./companyVariants.json";
import MERGE from "./companyMerge.json";
const MERGE_MAP = MERGE as Record<string, string>;
/** 空白・中点・大文字小文字だけ違う書き方、「○○建設」と「○○建設工業」の両方がある場合を、多いほうの書き方にそろえる表（scripts/name-variants.ts が作る。2026-12-15） */
const VARIANT_MAP = VARIANTS as Record<string, string>;

/**
 * 役割が施工・設計（・開発）のときだけ正式名に寄せる略称（2026-12-17）。
 * 「鹿島」「竹中」などは JV の中の略称で、施工の役割では大手そのものだが、同じ名前の別の会社（テナントの「株式会社鹿島」など）がありうるので、
 * 名前だけでまとめる表（companyMerge.json）には入れず、役割を見て寄せる。長谷川工務店は長谷工コーポレーションの1989年までの社名
 */
const BUILD_ROLES = new Set(["general_contractor", "designer"]);
const ROLE_ALIAS: Record<string, { to: string; roles?: ReadonlySet<string> }> = {
  鹿島: { to: "鹿島建設", roles: new Set(["general_contractor", "designer", "developer"]) },
  竹中: { to: "竹中工務店" },
  大林: { to: "大林組" },
  熊谷: { to: "熊谷組" },
  鴻池: { to: "鴻池組" },
  西松: { to: "西松建設" },
  飛島: { to: "飛島建設" },
  五洋: { to: "五洋建設" },
  大末: { to: "大末建設" },
  鉄建: { to: "鉄建建設" },
  前田建設: { to: "前田建設工業" },
  矢作建設: { to: "矢作建設工業" },
  東亜建設: { to: "東亜建設工業" },
  長谷川工務店: { to: "長谷工コーポレーション" },
};
/** 役割を見て略称を正式名に寄せる（寄せないときは元の名前のまま） */
export function roleAliasCompany(name: string, role: string): string {
  const a = ROLE_ALIAS[baseCanonical(name)];
  return a && (a.roles ?? BUILD_ROLES).has(role) ? a.to : name;
}

/** 書き方違いをそろえた比べるための鍵（まとめる表は使わない） */
export function nameKey(canonical: string): string {
  return canonical
    .replace(/^JR/i, "ジェイアール")
    .replace(/[\s・･]/g, "")
    .toLowerCase();
}

/** 画面に出す名前（法人の種類・支店などを外し、略称を正式名に寄せ、同じ会社・グループは本体の名前に） */
export function canonicalCompany(name: string): string {
  let v = canonicalMemo.get(name);
  if (v === undefined) canonicalMemo.set(name, (v = canonicalOf(name)));
  return v;
}
/** 正規化は正規表現が何本も走って重く、会社データが届くたびに全国分をやり直して画面が約2秒止まっていた。同じ書き方は1回だけ計算する（2026-12-22） */
const canonicalMemo = new Map<string, string>();
const baseMemo = new Map<string, string>();
const keyMemo = new Map<string, string>();
function canonicalOf(name: string): string {
  const s = baseCanonical(name);
  const k = nameKey(s);
  return MERGE_MAP[k] ?? VARIANT_MAP[k] ?? s;
}

/** まとめる表を使う前の名前（法人の種類・支店などを外し、略称を正式名に寄せる） */
export function baseCanonical(name: string): string {
  let v = baseMemo.get(name);
  if (v === undefined) baseMemo.set(name, (v = baseCanonicalOf(name)));
  return v;
}
function baseCanonicalOf(name: string): string {
  let s = name
    .normalize("NFKC")
    // ウィキペディア由来の混入：HTMLコメント（<!-- … -->）、画像名（Kagoshima.svg 鹿児島市 → 鹿児島市）
    .replace(/<!--.*?-->/g, "")
    .replace(/<!--.*$/, "")
    .replace(/^[A-Za-z]+ ?\.(?:svg|png|jpg)\s*/i, "")
    .replace(/株式会社|有限会社|合同会社|\(株\)|（株）|\(有\)|（有）/g, "")
    .replace(/^(?:学校法人\s*){2,}/, "学校法人")
    // 頭に付いた役割の名前（設計:松田平田設計・発注者:◯◯・幹事社:鹿島 → 会社名だけ。2026-12-17。決まった語だけ外す）
    .replace(/^\s*(?:原発注者|元発注者|発注者|施行者|特定建築者|建築主|幹事社|代表企業|指定管理|管理受託者|管理|設計|実施設計|基本設計|構造設計|監理|改修|改修時|賃貸)\s*:\s*(?=\S)/, "")
    // 英字だけの（）付き（ローソン (LAWSON)・みずほ銀行 (Mizuho Bank, Ltd.)）は本体の名前にする（JV は残す）
    .replace(/\s*\((?!JV\))[A-Za-z0-9 ,.&'-]+\)$/, "")
    .replace(/[\s　]+/g, " ")
    .trim();
  // 支店などは2回まで外す（例：○○建設 東京支店 本店 のような重なり）
  for (let k = 0; k < 2; k++) {
    const t = s.replace(BRANCH, "").trim();
    if (!t || t === s) break;
    s = t;
  }
  // 「○○建設一級建築士事務所」「○○設計・当社」「○○他」「・○○」は本体の会社名にそろえる（本体が2文字以上残るときだけ）
  for (const re of [/一級建築士事務所$/, /[・･]当社$/, /(?<=[^\sー])他$/, /^[・･]/]) {
    const t = s.replace(re, "").trim();
    if (t.length >= 2) s = t;
  }
  for (const [re, to] of ALIASES) if (re.test(s.replace(/\s/g, ""))) return to;
  // 表示では日本語のかっこに戻す（例：アスコットジャパン（22階以上））
  return (s || name).replace(/\(/g, "（").replace(/\)/g, "）");
}

/** 同じ会社かどうかを比べるための鍵（書き方違いを同じにする） */
export function companyKey(name: string): string {
  let v = keyMemo.get(name);
  if (v === undefined) keyMemo.set(name, (v = nameKey(canonicalCompany(name))));
  return v;
}
