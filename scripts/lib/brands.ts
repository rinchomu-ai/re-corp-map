/**
 * 建物名のブランド → 会社（推定）
 *
 * - 分譲マンションのブランドは「分譲時の開発会社（売主）」。現在の所有者（区分所有者）・管理会社ではない
 * - 賃貸ブランド・ホテル・商業施設は運営会社、会社名を冠したオフィスビルは所有者として扱う
 * - 誤判定を避けるため、原則として名前の先頭に付くブランドだけを使う（「新宿パークタワー」等の取り違え防止）
 * - 確実に分かる対応だけを載せる。迷うもの（短すぎる名前・同名ブランドが複数社にあるもの）は載せない
 */

export interface BrandRule {
  re: RegExp;
  brand: string;
  company: string;
  role: "developer" | "operator" | "owner";
  /** 分譲マンション等：分譲時の開発会社であることを注記する */
  kind: "分譲マンション" | "賃貸マンション" | "オフィス" | "商業施設" | "ホテル" | "物流施設";
  /** 同名の別物件が多いブランドは、所在する範囲（経度・緯度の矩形）でも絞る */
  area?: { w: number; s: number; e: number; n: number }[];
}
const TOKYO_23 = { w: 139.56, s: 35.52, e: 139.92, n: 35.82 };
const SAPPORO = { w: 141.2, s: 42.95, e: 141.5, n: 43.15 };

// 先頭の「ザ・」「THE」は無視して照合する
const P = String.raw`^(?:ザ[・･ ]?|THE ?)?`;
const r = (s: string, flags = "i") => new RegExp(P + s, flags);

export const BRAND_RULES: BrandRule[] = [
  // ---- 分譲マンション（分譲時の開発会社）----
  { re: r("パーク(?:コート|シティ|ホームズ|リュクス|ナード|タワー(?!ホテル))"), brand: "パークコート・パークシティ・パークホームズ・パークタワー等", company: "三井不動産レジデンシャル", role: "developer", kind: "分譲マンション" },
  { re: r("パークハウス"), brand: "ザ・パークハウス", company: "三菱地所レジデンス", role: "developer", kind: "分譲マンション" },
  { re: r("(?:シティ(?:タワー|ハウス|テラス)|ワールドシティタワーズ|city ?(?:tower|house|terrace)(?! hotel))"), brand: "シティタワー・シティハウス・シティテラス", company: "住友不動産", role: "developer", kind: "分譲マンション" },
  { re: r("(?:ブリリア|brillia)"), brand: "Brillia", company: "東京建物", role: "developer", kind: "分譲マンション" },
  { re: r("(?:プラウド|proud)"), brand: "プラウド", company: "野村不動産", role: "developer", kind: "分譲マンション" },
  { re: r("(?:ブランズ|branz)"), brand: "ブランズ", company: "東急不動産", role: "developer", kind: "分譲マンション" },
  { re: r("ライオンズ(?:マンション|プラザ|タワー|ガーデン|スクエア|シティ|フォーシア|ステーションプラザ)?"), brand: "ライオンズ", company: "大京", role: "developer", kind: "分譲マンション" },
  { re: r("グランドメゾン"), brand: "グランドメゾン", company: "積水ハウス", role: "developer", kind: "分譲マンション" },
  { re: r("クリオ(?!ビル)(?=[一-龯ぁ-んァ-ヶ]|$)"), brand: "クリオ", company: "明和地所", role: "developer", kind: "分譲マンション" },
  { re: r("サーパス"), brand: "サーパス", company: "穴吹工務店", role: "developer", kind: "分譲マンション" },
  { re: r("アルファ(?:ステイツ|スマート|グランデ)"), brand: "アルファステイツ", company: "あなぶき興産", role: "developer", kind: "分譲マンション" },
  { re: r("オーベル"), brand: "オーベル", company: "大成有楽不動産", role: "developer", kind: "分譲マンション" },
  { re: r("ローレル(?:コート|タワー|スクエア)"), brand: "ローレルコート・ローレルタワー", company: "近鉄不動産", role: "developer", kind: "分譲マンション" },
  { re: r("(?:グラン)?リビオ"), brand: "リビオ", company: "日鉄興和不動産", role: "developer", kind: "分譲マンション" },
  { re: r("エスリード"), brand: "エスリード", company: "日本エスリード", role: "developer", kind: "分譲マンション" },
  { re: r("ディアナコート"), brand: "ディアナコート", company: "モリモト", role: "developer", kind: "分譲マンション" },
  { re: r("ガーラ(?!便利|ンド)(?=[・･ ]|シティ|レジデンス|ステーション|ステージ|[一-龯])"), brand: "ガーラ", company: "FJネクスト", role: "developer", kind: "分譲マンション" },
  { re: r("グランスイート"), brand: "グランスイート", company: "丸紅", role: "developer", kind: "分譲マンション" },
  // ---- 賃貸マンション（運営）----
  { re: r("プライムメゾン"), brand: "プライムメゾン", company: "積水ハウス", role: "developer", kind: "賃貸マンション" },
  // 「ラトゥール」（中黒なし）や地方の同名物件は別会社が多い。中黒あり・東京23区と札幌の物件に限る
  { re: /^ラ[・･]トゥール(?![・･])\S/, brand: "ラ・トゥール", company: "住友不動産", role: "operator", kind: "賃貸マンション", area: [TOKYO_23, SAPPORO] },
  { re: r("パークアクシス"), brand: "パークアクシス", company: "三井不動産レジデンシャル", role: "developer", kind: "賃貸マンション" },
  // ---- 会社名を冠したオフィスビル（所有）----
  { re: /^住友不動産/, brand: "住友不動産○○ビル", company: "住友不動産", role: "owner", kind: "オフィス" },
  { re: /^ヒューリック/, brand: "ヒューリック○○ビル", company: "ヒューリック", role: "owner", kind: "オフィス" },
  { re: /^東京建物/, brand: "東京建物○○ビル", company: "東京建物", role: "owner", kind: "オフィス" },
  { re: /三井(?!住友)(?:ビル|ビルディング)/, brand: "○○三井ビルディング", company: "三井不動産", role: "owner", kind: "オフィス" },
  { re: /^NBF/, brand: "NBF", company: "日本ビルファンド投資法人", role: "owner", kind: "オフィス" },
  { re: /^KDX/, brand: "KDX", company: "KDX不動産投資法人", role: "owner", kind: "オフィス" },
  { re: /^JRE/, brand: "JRE", company: "ジャパンリアルエステイト投資法人", role: "owner", kind: "オフィス" },
  { re: /^PMO/, brand: "PMO", company: "野村不動産", role: "developer", kind: "オフィス" },
  // ---- 公式の一覧が読めない大手の、名前で確実に分かるビル（2026-11-08 追加）----
  { re: /^(六本木|虎ノ門|アーク|麻布台|表参道|愛宕グリーン|元麻布|オランダ)ヒルズ|(森|MORI)(JP)?タワー|^アーク森ビル|^アークヒルズ|^(ARK|ROPPONGI|TORANOMON|AZABUDAI) HILLS/i, brand: "○○ヒルズ・森タワー", company: "森ビル", role: "operator", kind: "オフィス", area: [TOKYO_23] },
  { re: /^(第\d+|\d+|虎ノ門\d*|西新橋\d*|新橋\d*|赤坂\d*|六本木\d*|愛宕|愛宕山|日本橋|後楽|恵比寿|神谷町|飯倉|芝公園|田町|元赤坂)森ビル$/, brand: "○○森ビル", company: "森ビル", role: "operator", kind: "オフィス", area: [TOKYO_23] },
  { re: /^東京ミッドタウン|三井タワー|^(COREDO|コレド)/i, brand: "東京ミッドタウン・三井タワー・COREDO", company: "三井不動産", role: "operator", kind: "オフィス" },
  { re: /^東急プラザ|^渋谷(ソラスタ|フクラス)|^(Shibuya Sakura Stage|渋谷サクラステージ)/i, brand: "東急プラザ・渋谷ソラスタ等", company: "東急不動産", role: "operator", kind: "オフィス" },
  { re: /トラスト(タワー|シティ)/, brand: "○○トラストタワー・トラストシティ", company: "森トラスト", role: "operator", kind: "オフィス", area: [TOKYO_23] },
  { re: /^愛宕(フォレスト|MORI)タワー|^愛宕グリーンヒルズ/i, brand: "愛宕グリーンヒルズ", company: "森ビル", role: "operator", kind: "オフィス", area: [TOKYO_23] },
  { re: /^泉ガーデン/, brand: "泉ガーデン", company: "住友不動産", role: "developer", kind: "オフィス", area: [TOKYO_23] },
  // ---- 商業施設（運営）----
  { re: /^イオンモール/, brand: "イオンモール", company: "イオンモール", role: "operator", kind: "商業施設" },
  { re: /^(?:三井ショッピングパーク)?\s*ららぽーと|^ラゾーナ川崎/, brand: "ららぽーと", company: "三井不動産", role: "operator", kind: "商業施設" },
  // ---- ホテル（運営）----
  { re: /^アパホテル/, brand: "アパホテル", company: "アパホテル", role: "operator", kind: "ホテル" },
  { re: /^東横(?:イン|INN)/i, brand: "東横イン", company: "東横イン", role: "operator", kind: "ホテル" },
  { re: /^(?:天然温泉\s*)?ドーミーイン/, brand: "ドーミーイン", company: "共立メンテナンス", role: "operator", kind: "ホテル" },
  { re: /^(?:ホテル)?ルートイン/, brand: "ルートイン", company: "ルートインジャパン", role: "operator", kind: "ホテル" },
  { re: /^リッチモンドホテル/, brand: "リッチモンドホテル", company: "アールエヌティーホテルズ", role: "operator", kind: "ホテル" },
  { re: /^スーパーホテル/, brand: "スーパーホテル", company: "スーパーホテル", role: "operator", kind: "ホテル" },
  { re: /^ダイワロイネットホテル/, brand: "ダイワロイネットホテル", company: "大和ハウスリアルティマネジメント", role: "operator", kind: "ホテル" },
  { re: /^ホテルマイステイズ/, brand: "ホテルマイステイズ", company: "マイステイズ・ホテル・マネジメント", role: "operator", kind: "ホテル" },
  { re: /^相鉄フレッサイン/, brand: "相鉄フレッサイン", company: "相鉄ホテルマネジメント", role: "operator", kind: "ホテル" },
  { re: /^カンデオホテルズ/, brand: "カンデオホテルズ", company: "カンデオ・ホスピタリティ・マネジメント", role: "operator", kind: "ホテル" },
  { re: /^(ホテル)?ヴィアイン/, brand: "ヴィアイン", company: "JR西日本ヴィアイン", role: "operator", kind: "ホテル" },
  { re: /^コンフォートホテル/, brand: "コンフォートホテル", company: "グリーンズ", role: "operator", kind: "ホテル" },
  // ---- 物流施設（開発）----
  { re: /^プロロジスパーク/, brand: "プロロジスパーク", company: "プロロジス", role: "developer", kind: "物流施設" },
  { re: /^GLP/, brand: "GLP", company: "日本GLP", role: "developer", kind: "物流施設" },
  { re: /^Dプロジェクト/, brand: "Dプロジェクト", company: "大和ハウス工業", role: "developer", kind: "物流施設" },
];

export const ROLE_LABEL = { developer: "開発", operator: "運営者", owner: "所有者" } as const;

/** 建物名に合うブランドの規則（最初に合ったもの）。名前は NFKC で正規化して照合 */
export function brandOf(name: string | null | undefined, lng?: number, lat?: number): BrandRule | null {
  if (!name) return null;
  const n = name.normalize("NFKC").trim();
  const inArea = (b: BrandRule) => !b.area || lng === undefined || lat === undefined || b.area.some((a) => lng >= a.w && lng <= a.e && lat >= a.s && lat <= a.n);
  return BRAND_RULES.find((b) => b.re.test(n) && inArea(b)) ?? null;
}

/** 参考情報の注記 */
export function brandNote(b: BrandRule): string {
  const base = `建物名のブランド「${b.brand}」から推定`;
  if (b.kind === "分譲マンション") return `${base}。分譲時の開発会社（売主）で、現在の所有者・管理会社ではない`;
  if (b.role === "owner") return `${base}。売却・共有の可能性あり`;
  return base;
}
