/**
 * 誤りと確かめた会社の関係を出さない（data/curated/relation-exclusions.json）。
 * 元データは取り直すと戻るので、書き換えずに公開データを作るときに外す。書いた条件が全部合う行だけが対象。
 */
export interface RelationExclusion {
  cid: string;
  role: string;
  company?: string;
  /** 情報源の種類（wikidata・jawiki・research など） */
  source?: string;
  /** 出典URLの一部 */
  url?: string;
  /** 会社名を分ける処理の後で外す（先に外すと、ほかの建物の会社名の分け方が変わるもの） */
  late?: boolean;
  reason: string;
  checked_at: string;
}
interface Item {
  role: string;
  company: string;
  source?: string;
  reference_urls: string[];
}

const strip = (s: string) => s.normalize("NFKC").replace(/株式会社|\s/g, "");

export function isExcludedRelation(cid: string, item: Item, list: readonly RelationExclusion[]): boolean {
  return list.some(
    (x) =>
      x.cid === cid &&
      x.role === item.role &&
      Boolean(x.company || x.url) &&
      (!x.company || strip(x.company) === strip(item.company)) &&
      (!x.source || x.source === item.source) &&
      (!x.url || (item.reference_urls.length > 0 && item.reference_urls.every((u) => u.includes(x.url!)))),
  );
}

/** 当てはまる行を hints から外し、外した数を返す */
export function applyRelationExclusions(hints: Record<string, { items: unknown[] }>, list: readonly RelationExclusion[]): number {
  let removed = 0;
  for (const cid of new Set(list.map((x) => x.cid))) {
    const h = hints[cid];
    if (!h) continue;
    const keep = h.items.filter((i) => !isExcludedRelation(cid, i as Item, list));
    removed += h.items.length - keep.length;
    h.items = keep;
  }
  return removed;
}
