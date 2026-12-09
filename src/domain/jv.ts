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
  // 1社だけ読めるときは、その会社が分かる場合に限り、その会社として扱う（例：東急コミュニティー共同事業体）
  if (uniq.length === 1 && known.has(uniq[0]) && uniq[0].length >= 3) return uniq;
  return uniq.length >= 2 ? uniq : null;
}

/** 「A・B」のように複数の会社が1つの名前で書かれているものを分ける。全部が知っている会社名（3文字以上）のときだけ。「&」は社名の一部が多いので使わない */
export function splitMulti(name: string, known: ReadonlySet<string>): string[] | null {
  if (!/[・、／/]/.test(name)) return null;
  const parts = name
    .normalize("NFKC")
    .split(/[・、／/]/)
    .map((p) => strip(p))
    .filter(Boolean);
  const uniq = [...new Set(parts)];
  if (uniq.length < 2 || !uniq.every((p) => p.length >= 3 && known.has(p))) return null;
  return uniq;
}
