/**
 * 違う棟に付いていた情報を、正しい棟へ移す（data/curated/building-moves.json。2027-01-01）
 * 物件一覧の所在地を住所検索した点から選んだ棟が、隣の小屋や別の建物になっていることがあった。
 * 公式サイトの地図の印・階数・延床面積で正しい棟が分かったものを移す。元の資料は変えない（publish のときに移す）
 */
export interface BuildingMove {
  from: string;
  to: string;
  /** 物件の名前。元の棟に付いている名前がこれと同じときだけ移す */
  name: string;
  lng: number;
  lat: number;
  /** 移した情報に付ける断り書き（推定で移したものだけ） */
  flag?: string;
}
type Item = { role: string; company: string; reference_urls: string[]; flags: string[] };
type Hint = { building_label: string | null; lng: number | null; lat: number | null; items: Item[] };

export const moveNameKey = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;/g, "'")
    .replace(/[\s・･\-‐－—–.,'’()（）]/g, "")
    .toLowerCase();

export function applyBuildingMoves(hints: Record<string, Hint>, moves: BuildingMove[]): { moved: number; skipped: number } {
  let skipped = 0;
  // 先に全部取り出してから置く（A→B、B→C のように続くときに混ざらないように）
  const taken: [BuildingMove, Hint][] = [];
  for (const m of moves) {
    const h = hints[m.from];
    if (!h || m.from === m.to || moveNameKey(h.building_label ?? "") !== moveNameKey(m.name)) {
      skipped++;
      continue;
    }
    taken.push([m, m.flag ? { ...h, items: h.items.map((i) => ({ ...i, flags: [...i.flags, m.flag!] })) } : h]);
    delete hints[m.from];
  }
  const nk = (c: string) => c.normalize("NFKC").replace(/株式会社|有限会社|\s/g, "");
  for (const [m, h] of taken) {
    const t = hints[m.to];
    if (!t) {
      hints[m.to] = { ...h, lng: m.lng, lat: m.lat };
      continue;
    }
    t.building_label ||= h.building_label;
    for (const i of h.items) {
      const same = t.items.find((x) => x.role === i.role && nk(x.company) === nk(i.company));
      if (!same) t.items.push(i);
      else for (const u of i.reference_urls) if (!same.reference_urls.includes(u)) same.reference_urls.push(u);
    }
  }
  return { moved: taken.length, skipped };
}
