/**
 * REIT が所有している建物の傾向（地図の参考情報から数える目安。2026-12-02 ユーザー指示「所有してる場所の傾向」）
 * - 地域：建物の位置で、都心・東京23区・首都圏・関西・名古屋・福岡・札幌・仙台・そのほかの地方に分ける
 * - 種類：建物名の言葉で、オフィス・物流・住宅・ホテル・商業・ヘルスケアに分ける（名前から分からないものは「そのほか」）
 */
export interface OwnedBuilding {
  name: string;
  lng: number | null;
  lat: number | null;
}

const AREAS: { label: string; box: [number, number, number, number] }[] = [
  { label: "都心（千代田・中央・港）", box: [139.725, 35.635, 139.79, 35.705] },
  { label: "東京23区", box: [139.56, 35.52, 139.92, 35.82] },
  { label: "首都圏（神奈川・埼玉・千葉・多摩）", box: [138.9, 34.9, 140.9, 36.3] },
  { label: "関西", box: [134.8, 34.2, 136.3, 35.3] },
  { label: "名古屋圏", box: [136.5, 34.7, 137.5, 35.5] },
  { label: "福岡", box: [130.1, 33.3, 130.8, 33.9] },
  { label: "札幌", box: [141.0, 42.8, 141.7, 43.3] },
  { label: "仙台", box: [140.6, 38.0, 141.2, 38.5] },
];

const KINDS: { label: string; re: RegExp }[] = [
  { label: "物流", re: /ロジ|物流|倉庫|ディストリビューション|配送|LOGI|MFLP|GLP|プロロジス|DPL|[^a-z]LP[^a-z]?|流通センター|Marq|IMPACT|ESR/i },
  { label: "ホテル", re: /ホテル|イン$|イン[^タ]|INN|旅館|リゾート|ステイ|HOTEL|MIMARU|ドーミー/i },
  { label: "ヘルスケア", re: /病院|介護|老人|ケア|クリニック|メディカル/ },
  { label: "住宅", re: /レジデンス|レジディア|マンション|ハイツ|コート|アパート|ドエル|メゾン|パークアクシス|コンフォリア|ハウス|プラウド|ブランズ|アーバネックス|寮|RESIDENCE|カスタリア|プライムアーバン|アーバンフラッツ|ラグゼナ|ロイヤルパークス|グランルージュ|ベルファース|ハイム|ブローテ|アトリア|アドバンス|ラ・?トゥール|レジ|フラッツ|クレスト|スタイリオ|アパートメント/i },
  { label: "商業", re: /モール|ショッピング|SC$|ららぽーと|イオン|パルコ|アウトレット|店$|マーケット|スーパー|ラ・?フェット|ゆめタウン|アリオ|フジグラン|ララガーデン|aune|Luz|シーノ|ガーデン|ウォーク|テラス|FESTA|アルカ|コナミ/i },
  { label: "オフィス", re: /ビル|タワー|オフィス|センター|スクエア|ビルディング|プレイス|OFFICE|BLDG|BUILDING|フォレスト|フロント|PMO|BIZCORE|KDX|L.Biz|会館|ゲートシティ|クロス|グローブ|TWIN21|イトシア|プラザ/i },
];

const count = (labels: string[]) => {
  const m = new Map<string, number>();
  for (const l of labels) m.set(l, (m.get(l) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
};

export function areaOf(lng: number | null, lat: number | null): string | null {
  if (lng === null || lat === null) return null;
  for (const a of AREAS) if (lng >= a.box[0] && lat >= a.box[1] && lng <= a.box[2] && lat <= a.box[3]) return a.label;
  return "そのほかの地方";
}
export function kindOf(name: string | null | undefined): string {
  const n = (name ?? "").normalize("NFKC");
  return KINDS.find((k) => k.re.test(n))?.label ?? "そのほか";
}

/** 所有している建物の、地域と種類の内訳（多い順） */
export function portfolioOf(buildings: OwnedBuilding[]): { count: number; areas: [string, number][]; kinds: [string, number][] } {
  return {
    count: buildings.length,
    areas: count(buildings.map((b) => areaOf(b.lng, b.lat)).filter((x): x is string => !!x)),
    kinds: count(buildings.map((b) => kindOf(b.name))),
  };
}

/** 「都心 12棟・東京23区 5棟…」のような短い文（上位3つ。割合つき） */
export function summarize(list: [string, number][], total: number, top = 3): string {
  return list
    .slice(0, top)
    .map(([l, n]) => `${l} ${n}棟（${Math.round((n / Math.max(1, total)) * 100)}%）`)
    .join("・");
}
