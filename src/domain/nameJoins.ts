/**
 * 取り込みのときに「・」で切れた会社名をつなぎ直す（data/curated/company-name-joins.json。2026-12-30）。
 * 元データは「A・B」を全部切っているので、1社だと出典の本文で確かめた名前だけを、同じ建物・同じ役割で並んでいるときに戻す
 */
export interface NameJoin {
  /** つなぎ直した名前 */
  name: string;
  /** 切れた後の名前。書かなければ name を「・」で切ったもの */
  parts?: string[];
}
interface Item {
  key: string;
  role: string;
  company: string;
  company_wikidata: string;
  flags: string[];
  reference_urls: string[];
}

const norm = (s: string) => s.normalize("NFKC").replace(/株式会社|有限会社|\(株\)|\(有\)|\s/g, "");

/** 先頭の部分の名前 → つなぎ方（長いものを先に） */
export function indexJoins(joins: readonly NameJoin[]): Map<string, { name: string; parts: string[] }[]> {
  const m = new Map<string, { name: string; parts: string[] }[]>();
  for (const j of joins) {
    const parts = (j.parts ?? j.name.split("・")).map(norm);
    if (parts.length < 2) throw new Error(`つなぐ部分が足りない: ${j.name}`);
    (m.get(parts[0]) ?? m.set(parts[0], []).get(parts[0])!).push({ name: j.name, parts });
  }
  for (const v of m.values()) v.sort((a, b) => b.parts.length - a.parts.length);
  return m;
}

/** 1棟分の会社の行をつなぎ直す。つないだ数を返す */
export function joinSplitNames<T extends Item>(items: T[], index: ReturnType<typeof indexJoins>): { items: T[]; joined: number } {
  if (!items.some((i) => index.has(norm(i.company)))) return { items, joined: 0 };
  const drop = new Set<T>();
  const renamed = new Map<T, T>();
  for (const role of new Set(items.map((i) => i.role))) {
    const list = items.filter((i) => i.role === role);
    for (let a = 0; a < list.length; a++) {
      const hit = index.get(norm(list[a].company))?.find((j) => j.parts.every((p, k) => list[a + k] && norm(list[a + k].company) === p && list[a + k].reference_urls.some((u) => list[a].reference_urls.includes(u))));
      if (!hit) continue;
      const it = list[a];
      for (let k = 1; k < hit.parts.length; k++) drop.add(list[a + k]);
      const same = list.find((x) => !drop.has(x) && x !== it && norm(x.company) === norm(hit.name));
      if (same) drop.add(it);
      else renamed.set(it, { ...it, key: `${role}|research:${hit.name}`, company: hit.name, company_wikidata: `research:${hit.name}`, flags: [...it.flags, "切れていた会社名を出典の表記に戻した"] });
      a += hit.parts.length - 1;
    }
  }
  if (!drop.size && !renamed.size) return { items, joined: 0 };
  return { items: items.filter((i) => !drop.has(i)).map((i) => renamed.get(i) ?? i), joined: renamed.size || 1 };
}
