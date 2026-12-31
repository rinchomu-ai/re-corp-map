/**
 * 不動産会社の「売上ランク」の色分け（2026-12-31 ユーザー指示：会社ごとの色とは別に、大企業を売上の段ごとに6色で塗るボタン）
 *
 * - 段は売上高の金額帯で6つ。会社によって連結・単体・親会社の不動産部門の売上が混ざるので、画面には「目安」と書く
 * - 売上の根拠は data/curated/developer-ranks.json（決算期・基準・出典つき）。段が変わったらここも直す
 * - 会社ごとの色（companyColors.ts）と同じく「所有 → 開発 → 運営」の順に見て、最初に40社のどれかが見つかった関係で塗る。
 *   同じ関係に2社以上あるとき（共同開発）は、段が上の会社で塗る
 */
import { majorOf, sponsorMajor } from "./companyColors";
import type { HintBuilding } from "./hints";

export type RankKey = "SSS" | "SS" | "S" | "A" | "B" | "C";
export interface DeveloperRank {
  key: RankKey;
  label: string;
  color: string;
  companies: { name: string; match: RegExp }[];
}

const c = (name: string, match: RegExp) => ({ name, match });

export const DEVELOPER_RANKS: DeveloperRank[] = [
  { key: "SSS", label: "2兆円以上", color: "#8a5a00", companies: [c("三井不動産", /^三井不動産/)] },
  {
    key: "SS",
    label: "1兆〜2兆円未満",
    color: "#f76707",
    companies: [c("三菱地所", /^三菱地所/), c("東急不動産", /^(東急不動産|東急リバブル|東急住宅リース|東急リゾーツ|東急コミュニ)/), c("住友不動産", /^住友不動産/)],
  },
  {
    key: "S",
    label: "4,000億〜1兆円未満",
    color: "#d6336c",
    companies: [
      c("野村不動産", /^野村不動産/),
      c("ヒューリック", /^ヒューリック/),
      c("東京建物", /^東京建物/),
      c("イオンモール", /^イオンモール$/),
      c("森ビル", /^森ビル/),
      c("阪急阪神不動産", /^(阪急阪神不動産|阪急不動産)/),
    ],
  },
  {
    key: "A",
    label: "1,000億〜4,000億円未満",
    color: "#7048e8",
    companies: [
      c("森トラスト", /^森トラスト/),
      c("日鉄興和不動産", /^(日鉄興和不動産|新日鉄興和不動産)/),
      c("東急", /^(東急|東急電鉄|東京急行電鉄)$/),
      c("サンケイビル", /^サンケイビル/),
      c("中央日本土地建物", /^(中央日本土地建物|日本土地建物|中央不動産$)/),
      c("霞ヶ関キャピタル", /^霞[ヶケが]関キャピタル/),
      c("近鉄不動産", /^近鉄不動産/),
      c("関電不動産開発", /^関電不動産/),
      c("エスコン", /^(日本エスコン|エスコン$)/),
      c("京阪電鉄不動産", /^京阪電鉄不動産/),
      c("NTT都市開発", /^NTT都市開発/),
      c("大成有楽不動産", /^(大成有楽不動産|有楽土地)/),
    ],
  },
  {
    key: "B",
    label: "500億〜1,000億円未満",
    color: "#1c7ed6",
    companies: [
      c("小田急不動産", /^小田急不動産/),
      c("日本郵政不動産", /^日本郵政不動産/),
      c("伊藤忠都市開発", /^(伊藤忠都市開発|JR東日本伊藤忠不動産開発)/),
      c("相鉄不動産", /^相鉄不動産/),
      c("モリモト", /^モリモト$/),
      c("長谷工不動産", /^長谷工(不動産|リアルエステート)/),
      c("大京", /^大京$/),
      c("総合地所", /^総合地所/),
      c("東神開発", /^東神開発/),
      c("平和不動産", /^平和不動産/),
    ],
  },
  {
    key: "C",
    label: "500億円未満",
    color: "#2f9e44",
    companies: [
      c("京急不動産", /^京急不動産/),
      c("安田不動産", /^安田不動産/),
      c("三菱商事都市開発", /^三菱商事都市開発/),
      c("三井物産都市開発", /^三井物産都市開発/),
      c("トヨタ不動産", /^(トヨタ不動産|東和不動産$)/),
      c("清水総合開発", /^清水総合開発/),
      c("丸紅都市開発", /^丸紅都市開発/),
      c("NOT A HOTEL", /^(NOTAHOTEL|NOTA$)/i),
    ],
  },
];

/** 40社以外の会社が関わる建物（ランクの色が目立つよう、薄い色にする） */
export const RANK_OTHER_COLOR = "#f0d9e3";

const norm = (s: string) => s.normalize("NFKC").replace(/株式会社|\s/g, "");

const find = (name: string) => DEVELOPER_RANKS.find((r) => r.companies.some((x) => x.match.test(name))) ?? null;

/** 会社の段。子会社・REIT は、親会社（会社ごとの色と同じ見分け方）の段。40社でなければ null */
export function rankOf(company: string, reitGroup?: (name: string) => string | null | undefined): DeveloperRank | null {
  const own = find(norm(company));
  if (own) return own;
  const major = majorOf(company) ?? (reitGroup && company.includes("投資法人") ? sponsorMajor(reitGroup(company)) : null);
  // 「東急電鉄系」は東急百貨店・東急ホテルズなど不動産以外も含むので、東急そのものだけを段に入れる
  return major && major.key !== "tokyu-rail" ? find(norm(major.name)) : null;
}

/** 建物の売上ランクの色。40社以外の会社だけなら薄い色、所有・開発・運営の情報がなければ null */
export function buildingRankColor(b: HintBuilding, reitGroup?: (name: string) => string | null | undefined): { color: string; rank: DeveloperRank | null } | null {
  let any = false;
  for (const role of ["owner", "developer", "operator"]) {
    const ranks = b.items.filter((i) => i.role === role).map((i) => ((any = true), rankOf(i.company, reitGroup)));
    const top = DEVELOPER_RANKS.find((r) => ranks.includes(r));
    if (top) return { color: top.color, rank: top };
  }
  return any || b.items.some((i) => i.role === "other" && i.role_label === "設置者") ? { color: RANK_OTHER_COLOR, rank: null } : null;
}
