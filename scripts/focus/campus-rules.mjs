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
  if (kind === "病院" && /大学(?!.*病院)|看護(?:専門)?学校|老人|ケアハウス|訪問看護|介護老人/.test(n) && !/病院/.test(n)) return true;
  return false;
}
