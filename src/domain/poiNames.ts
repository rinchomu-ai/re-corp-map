/**
 * 名前のない建物に、中にある施設（OSM の店・会社・ホテルなどの点）の名前から呼び名を付ける
 *
 * - 建物そのものの名前ではないので、画面では「施設名から推定」と分かるように出す
 * - 建物単位の施設（ホテル・病院・大学・役所・百貨店など）が1つだけなら、その名前を建物名として使う
 *   （保育園・図書館・会社の事務所などはテナントのことが多いので「〜が入る建物」にする）
 * - それ以外（店が複数など）は「〇〇など3件が入る建物」のように、入っている施設として示す
 */

/** [名前, 種類("shop=convenience" など)] */
export type Poi = [string, string];

// 建物そのものを代表しやすい施設（ふつう建物の大半を使う）。保育園・図書館・会社の事務所などは
// タワーマンションや複合ビルの一部に入るテナントのことが多いので、建物名には使わない
const BUILDING_LEVEL = [
  /^tourism=(hotel|hostel|guest_house|motel)$/,
  /^amenity=(hospital|university|college|townhall|courthouse|police|fire_station)$/,
  /^healthcare=hospital$/,
  /^shop=(department_store|mall)$/,
];
const MIDDLE = [/^amenity=(bank|post_office|clinic|doctors|dentist|theatre|cinema|school|kindergarten|library|community_centre|nursing_home)$/, /^healthcare=/, /^company=/, /^office=/, /^tourism=apartment$/];

/** 呼び名に使う優先度（小さいほど建物を代表しやすい） */
export function poiPriority(kind: string): number {
  // 資料の物件名（"name:マンションナビ" など。scripts/ingest/extra-names.ts）は建物そのものの名前なので最優先
  if (kind.startsWith("name:")) return -1;
  if (BUILDING_LEVEL.some((r) => r.test(kind))) return 0;
  if (MIDDLE.some((r) => r.test(kind))) return 1;
  return 2;
}

/** 優先度順・名前の重複なしに並べる */
export function rankPois(pois: Poi[]): Poi[] {
  const seen = new Set<string>();
  return [...pois]
    .sort((a, b) => poiPriority(a[1]) - poiPriority(b[1]))
    .filter(([n]) => (seen.has(n) ? false : (seen.add(n), true)));
}

export interface PoiLabel {
  /** 画面に出す呼び名 */
  label: string;
  /** 建物名として使ったか（false なら「〜が入る建物」） */
  asName: boolean;
  /** 資料の物件名を使ったときの出典名（"マンションナビ" など） */
  source?: string;
}

/** 名前のない建物の呼び名。施設がなければ null */
export function poiLabel(pois: Poi[] | null | undefined): PoiLabel | null {
  const r = rankPois(pois ?? []);
  if (!r.length) return null;
  if (r[0][1].startsWith("name:")) return { label: r[0][0], asName: true, source: r[0][1].slice(5) };
  const buildingLevel = r.filter(([, k]) => poiPriority(k) === 0);
  if (buildingLevel.length === 1 && r.length <= 3) return { label: buildingLevel[0][0], asName: true };
  const head = r.slice(0, 2).map(([n]) => n).join("・");
  return { label: r.length > 2 ? `${head}など${r.length}件が入る建物` : `${head}が入る建物`, asName: false };
}
