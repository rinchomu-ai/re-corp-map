/**
 * 共同企業体（JV）の名前を構成会社に分ける（2026-12-08 利用者指示：JV は会社ごとに1行にして、JVであることを書く）
 *   「戸田建設・広成建設共同企業体」→ 戸田建設／広成建設
 *   「戸田建設広成建設建設共同企業体」（区切りなし）→ 知っている会社名で切れるときだけ分ける
 * 分けられないもの（構成会社が1社しか読めない・会社名が分からない）は null（そのまま）
 */
const JV_TAIL = /(?:特定)?(?:建設工事)?(?:共同企業体|共同事業体|ジョイントベンチャー|JV|ＪＶ)$/i;
const SEP = /[・･、,，／/＆&+＋]/;
const strip = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/株式会社|有限会社|\(株\)|\(有\)/g, "")
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/\s+/g, "")
    .trim();

export function isJvName(name: string): boolean {
  return JV_TAIL.test(name.normalize("NFKC").replace(/[（(][^）)]*[）)]\s*$/, "").trim());
}

/** known: 知っている会社名（株式会社などを外した形）。区切りのない JV を切るのに使う */
export function splitJv(name: string, known: ReadonlySet<string>): string[] | null {
  let s = strip(name.normalize("NFKC").replace(/[（(][^）)]*[）)]\s*$/, ""));
  if (!JV_TAIL.test(s)) return null;
  s = s.replace(JV_TAIL, "").replace(/(?:建設工事|工事)$/, "");
  // 施設の名前をそのまま使った共同企業体（構成会社は書かれていない）
  if (/マリン・ユース・センター$|^デザイン・クリエイティブセンター神戸/.test(s)) return null;
  let parts: string[] | null = null;
  if (SEP.test(s)) parts = s.split(SEP).map((p) => p.replace(/(?:建設工事)?$/, "")).filter(Boolean);
  else {
    // 区切りなし：知っている会社名で先頭から切る。最後に「建設」だけ余るのは「…建設共同企業体」の建設
    const memo = new Map<number, string[] | null>();
    const go = (i: number): string[] | null => {
      if (i >= s.length) return [];
      if (/^(?:建設|工事|建設工事|設計|施工|設計施工)$/.test(s.slice(i))) return [];
      if (memo.has(i)) return memo.get(i)!;
      let best: string[] | null = null;
      for (let j = s.length; j > i + 2; j--) {
        const w = s.slice(i, j);
        if (!known.has(w)) continue;
        const rest = go(j);
        if (rest) {
          best = [w, ...rest];
          break;
        }
      }
      memo.set(i, best);
      return best;
    };
    parts = go(0);
  }
  if (!parts) return null;
  const uniq = [...new Set(parts.map((p) => p.trim()).filter((p) => p.length >= 2))];
  if (uniq.some((p) => NAME_PART.test(p))) return null;
  // 1社だけ読めるときは、その会社が分かる場合に限り、その会社として扱う（例：東急コミュニティー共同事業体）
  if (uniq.length === 1 && known.has(uniq[0]) && uniq[0].length >= 3) return uniq;
  return uniq.length >= 2 ? uniq : null;
}

/** 会社名の一部にしか使わない語。「・」の前後がこれだけなら、1社の名前の途中（セブン-イレブン・ジャパン、ニシザワ・ホールディングス） */
const NAME_PART =
  /^(?:ジャパン|ホールディングス?|グループ|コーポレーション|カンパニー|パートナーズ?|アソシエイツ|サービス|エステート|コミュニティー?|インベストメント|アドバイザーズ|デベロップメント|ディベロップメント|エンタープライズ|プランニング|クラブ|トラスト|アンド|(?:建築|都市)(?:・?都市)?(?:設計|計画)(?:事務所|工房))$/;
const LEGAL_G = /株式会社|有限会社|合同会社|合資会社|(?:公益|一般)?(?:財団|社団)法人|(?:地方)?独立行政法人|学校法人|医療法人|社会福祉法人|\(株\)|\(有\)/g;
/** カタカナ・英字だけの名前でも、それだけで1社と分かる終わり方（アパホーム・アパマンション、グローバルコミュニティ・プレサンスコミュニティ） */
const KANA_COMPANY = /.{2,}(?:コミュニティー?|ホームズ?|ハウス|マンション|トラスティ|レーベン)$/;
const COMPANY_END = /(?:建設|工務店|組|不動産|地所|鉄道|電鉄|銀行|設計|事務所|工業|電機|薬局|(?<!再開発)組合|[都道府県市区町村])$/;

/**
 * 「・」の入った名前が、2社の並びではなく1社の名前か（2026-12-30。「セブン-イレブン・ジャパン」が2つに切れ、「ジャパン」が約1.4万棟に出ていた）。
 * 「、」「/」は社名に使わないので対象外
 */
export function isSingleDotName(name: string): boolean {
  const s = name.normalize("NFKC").trim();
  if (!/[・･]/.test(s) || /[、,/]/.test(s)) return false;
  const parts = s.split(/[・･]/).map(strip).filter(Boolean);
  if (parts.some((p) => NAME_PART.test(p))) return true;
  if (/(?:鉄道建設・運輸施設整備支援機構|地区市街地再開発組合|アンデルセン・パン生活文化研究所)$/.test(s)) return true;
  // カタカナ・英字だけの並び（カルチュア・コンビニエンス・クラブ、ローソン・ユナイテッドシネマ）
  if (parts.every((p) => /^[ァ-ヶーA-Za-z0-9&'’.\-‐－]+$/.test(p)) && !parts.every((p) => KANA_COMPANY.test(p))) return true;
  // 「○○協会・○○組合グループ」のように、途中の部分が団体の名前で終わっていれば別の団体
  if (parts.slice(0, -1).some((p) => /(?:協会|財団|公社|機構|公団|事業団|組合)$/.test(p))) return false;
  // 法人の種類が、名前の頭か終わりに1つだけ（株式会社リーガル・フェイス、公益財団法人松山市文化・スポーツ振興財団）
  const legal = [...s.matchAll(LEGAL_G)];
  if (legal.length === 1 && (legal[0].index === 0 || legal[0].index + legal[0][0].length === s.length) && !parts.every((p) => COMPANY_END.test(p))) return true;
  return false;
}

/** 「A・B」のように複数の会社が1つの名前で書かれているものを分ける。全部が知っている会社名（3文字以上）のときだけ。「&」は社名の一部が多いので使わない */
export function splitMulti(name: string, known: ReadonlySet<string>): string[] | null {
  if (!/[・、／/]/.test(name) || isSingleDotName(name)) return null;
  const parts = name
    .normalize("NFKC")
    .split(/[・、／/]/)
    .map((p) => strip(p))
    .filter(Boolean);
  const uniq = [...new Set(parts)];
  if (uniq.length < 2 || !uniq.every((p) => p.length >= 3 && known.has(p))) return null;
  return uniq;
}
