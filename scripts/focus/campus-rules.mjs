/** 大学・病院の敷地の中にあっても、別の施設として扱う棟か（2027-01-03 ユーザー指示「施設が別なら別でいい」）。campus-owner.mjs と facility-groups.ts が使う */
export function own(kind, site, name, building) {
  const n = String(name ?? "").normalize("NFKC"), s = String(site).normalize("NFKC");
  if (!/食堂|生協|生活協同|購買/.test(n) && /^(?:church|temple|shrine|place_of_worship|retail|supermarket|hotel|apartments|house|detached|train_station)$/.test(building) && !n.includes("寮")) return true;
  if (!n) return false;
  if (/食堂|生協|生活協同|購買|売店/.test(n)) return false; // 学内の食堂・購買は施設の一部
  if (/(?:銀行|信用金庫|郵便局|ATM|ローソン|セブン.?イレブン|ファミリーマート|ミニストップ|デイリーヤマザキ|スターバックス|タリーズ|薬局|マンション|アパート|ハイツ|ビル店|交番|神社|ホテル|マクドナルド)/.test(n) || /^(?!.*(?:生協|購買)).*店$/.test(n)) return true;
  if (/保育|幼稚園|こども園/.test(n) && !/保育|幼稚園|こども/.test(s)) return true;
  if (/(?:小学校|中学校|高等学校|中等部|高等部|特別支援学校|高校)/.test(n) && !/(?:小学校|中学校|高等学校|特別支援|高校)/.test(s)) return true;
  if (kind === "大学" && /(?<!動物)病院|医療センター/.test(n) && !/動物|獣医/.test(n) && !/病院/.test(s)) return true;
  if (kind === "病院" && /クリニック/.test(n) && !/附属|付属/.test(n) && !n.includes(s.slice(0, 3))) return true; // 敷地の中のほかの診療所
  if (kind === "病院" && /大学(?!.*病院)|看護(?:専門)?学校|老人|ケアハウス|訪問看護|介護老人/.test(n) && !/病院/.test(n)) return true;
  return false;
}

/** 地図で「学校」や種類なしになっている敷地のうち、名前から大学・短大・大学校と分かるもの（2027-01-03。約200校が抜けていた） */
export function uniName(name, amenity) {
  const n = String(name ?? "").normalize("NFKC").trim();
  if (!/大学|短期/.test(n) || /附属|付属|系属|高等学校|高等学院|中等|中学|小学校|幼稚園|高校|こども園|保育|特別支援|第[一二三四]学園|土浦日本|寮|宿舎|ハウス|マンション|会館|店$|大学前|銀行|薬局|変電|発電|駐車場|ラーメン|予定地|跡/.test(n)) return false;
  return amenity === "school" || (!amenity && /(?:大学|学部|短期大学部?|大学校)[)]?$|キャンパス|校地|校舎|研究所|センター|グラ?ウ?ンド|運動場|競技場|農場|号館/.test(n));
}
/** 敷地の一覧（campus-0〜3.json）をまとめる。区画をまたぐ敷地は複数のファイルに分かれているので、棟を足し合わせる（上書きすると棟が消える） */
export function mergeSites(list) {
  const out = {};
  for (const part of list) for (const [sid, s] of Object.entries(part)) {
    const o = (out[sid] ??= { ...s, b: [] }), have = new Set(o.b.map((x) => x[0]));
    for (const b of s.b) if (!have.has(b[0])) o.b.push(b);
  }
  return out;
}
