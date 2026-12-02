/**
 * 地図の「不動産会社」タブに並べる会社かどうか（2026-12-02 ユーザー指示「不動産会社じゃないのを含みすぎ。せいぜい数百」）
 *
 * 分譲・所有・管理で出てくる会社のうち、次のどれかに当たるものだけを不動産会社とみなす
 *  - 名前に不動産業の言葉がある（不動産・地所・都市開発・コミュニティ・住宅・ハウス・レジデンス・管理 など）
 *  - Wikidata で不動産業とされている
 *  - 不動産業でない業種の言葉（鉄道・商事・銀行・保険・大学・病院・ホテル・工業 など）が名前になく、
 *    関わる建物のうち分譲・所有・管理が8割以上
 * 当たらない会社（鉄道会社・商社・学校など）は「すべて」タブと検索から選べる
 */

/** 不動産業の言葉（これが名前にあれば、ほかの業種の言葉があっても不動産会社。例：京阪電鉄不動産・大和ハウス工業） */
const ESTATE_WORD =
  /不動産|地所|土地|建物|住宅|ハウス|ホーム|ハウジング|レジデン|リアルティ|エステート|都市開発|デベロップ|コミュニティ|管理|ビルディング|プロパティ|アセット|興産|公社|都市再生機構|マンション|リビング|ライフ/;
/** 不動産業でない業種の言葉 */
const OTHER_TRADE =
  /鉄道|電鉄|旅客|貨物|商事|物産|丸紅|伊藤忠|日商岩井|双日|兼松|銀行|信用金庫|信金|生命|保険|証券|信販|リース|大学|学園|学院|学校|病院|医療|医師会|政府|大使館|役所|役場|エレベーター|ビルシステム|ホテル|旅館|電力|ガス|交通|タクシー|バス|自動車|製作所|製鉄|製紙|工業|電機|電気|製薬|新聞|放送|テレビ|郵便|郵政|協会|組合|財団|社団|法人|神社|寺|教会|百貨店|高島屋|三越|大丸|そごう|帝国|鉱業|エンジニアリング|ニチメン|トーメン|日綿/;
/** 関わる建物のうち、分譲・所有・管理がこの割合以上なら不動産会社とみなす */
export const ESTATE_SHARE = 0.8;
/** 参考情報だけの会社は、分譲・所有・管理の建物がこの数以上のときだけ不動産会社タブのボタンに出す */
export const ESTATE_MIN_BUILDINGS_UNVERIFIED = 10;

export function isEstateCompany(name: string, opts: { isRealEstate?: boolean; estateBuildings: number; allBuildings: number }): boolean {
  if (opts.estateBuildings <= 0) return false;
  const n = name.normalize("NFKC");
  if (ESTATE_WORD.test(n)) return true;
  if (opts.isRealEstate) return true;
  if (OTHER_TRADE.test(n)) return false;
  return opts.allBuildings > 0 && opts.estateBuildings / opts.allBuildings >= ESTATE_SHARE;
}
