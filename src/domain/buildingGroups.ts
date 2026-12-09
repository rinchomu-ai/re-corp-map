/** 同じ建物の別ポリゴンへ会社情報を広げる（publish 用の純粋関数） */
export type GroupMember = { cid: string; name: string | null; lng: number; lat: number };
export type BuildingGroup = { id: string; name: string; members: GroupMember[] };
type Item = { key?: string; role: string; company: string; flags?: string[] };
type Hint = { building_label: string; wikidata_item: string; lng: number | null; lat: number | null; items: Item[] };

export const GROUP_FLAG = "同じ建物の別の部分から（名前が同じで接している）";
const sig = (h: Hint) => h.items.map((i) => i.role + "|" + i.company).sort().join(";");

/**
 * グループ内で、情報のある部分が全部同じ内容なら、情報のない部分にコピーする。
 * 情報のある部分どうしで内容が違う（別の会社）グループは、どこにも広げない（conflicts に数える）。
 */
export function applyBuildingGroups(hints: Record<string, Hint>, groups: BuildingGroup[]) {
  let filled = 0, conflicts = 0;
  for (const g of groups) {
    const has = g.members.filter((m) => hints[m.cid]?.items.length);
    if (!has.length || has.length === g.members.length) continue;
    if (new Set(has.map((m) => sig(hints[m.cid]))).size > 1) { conflicts++; continue; }
    const src = hints[has[0].cid];
    for (const m of g.members) {
      if (hints[m.cid]) continue;
      hints[m.cid] = {
        building_label: m.name ?? src.building_label, wikidata_item: "", lng: m.lng, lat: m.lat,
        items: src.items.map((i) => ({ ...i, flags: [...new Set([...(i.flags ?? []), GROUP_FLAG])] })),
      };
      filled++;
    }
  }
  return { filled, conflicts };
}
