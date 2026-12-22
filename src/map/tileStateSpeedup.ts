/**
 * 地図の部品（MapLibre 6）の、建物ごとの状態（色・高さ）の付け方を速くする（2026-12-22）
 *
 * 部品は、タイルが1枚届くたびに、状態を付けた建物を全部（高さだけで約20万棟）そのタイルの中から探すため、1枚で0.08〜0.25秒止まり、
 * 地図を動かすとカクついていた。逆に、そのタイルにある建物（数千棟）だけを状態の表から引くようにする。結果は同じ。
 * 部品の内側を触るので、作りが変わっていて使えないときは、何もせず元の動きのままにする
 */
import type { Map as MLMap } from "maplibre-gl";
import murmur3 from "murmurhash-js";

type State = Record<string, unknown>;
type ById = Record<string, State>;
type ForTile = Record<string, { id: string; state: State }[]>;
interface Bucket {
  layers: { sourceLayer?: string }[];
  stateDependentLayers?: unknown[];
  programConfigurations?: { _featureMap?: { ids: ArrayLike<number>; indexed: boolean } };
}
interface Tile {
  buckets: Record<string, Bucket>;
  setFeatureState(states: ForTile, style: unknown, revision: number): void;
}
interface InView {
  getAllTiles(): Tile[];
  setFeatureState(states: ForTile, style: unknown, revision: number): void;
}
interface SourceState {
  state: Record<string, ById>;
  stateChanges: Record<string, ById>;
  revision: number;
  initializeTileState(tile: Tile, style: unknown): void;
  coalesceChanges(inView: InView, style: unknown): void;
}

/** 部品の中での建物番号の数え方（data/feature_position_map.ts の getNumericId と同じ） */
const numericId = (id: string): number => {
  const n = +id;
  return !Number.isNaN(n) && n <= Number.MAX_SAFE_INTEGER ? n : murmur3(id);
};

/** このタイルにある建物のうち、状態のあるものだけを返す。タイルの中身が読めないときは null */
export function statesForTile(tile: Tile, layer: string, index: Map<number, string[]>, pick: (id: string) => State | undefined): ForTile[string] | null {
  const out: ForTile[string] = [];
  const seen = new Set<number>();
  for (const k in tile.buckets) {
    const b = tile.buckets[k];
    if (!b.stateDependentLayers?.length || b.layers[0]?.sourceLayer !== layer) continue;
    const map = b.programConfigurations?._featureMap;
    if (!map?.indexed) return null;
    for (let i = 0; i < map.ids.length; i++) {
      const n = map.ids[i];
      if (seen.has(n)) continue;
      seen.add(n);
      for (const id of index.get(n) ?? []) {
        const state = pick(id);
        if (state) out.push({ id, state });
      }
    }
  }
  return out;
}

const MANY = 2000;

export function speedUpTileState(map: MLMap, source: string): boolean {
  const st = (map as unknown as { style?: { tileManagers?: Record<string, { _state?: SourceState }> } }).style?.tileManagers?.[source]?._state;
  if (!st || typeof st.initializeTileState !== "function" || typeof st.coalesceChanges !== "function" || !st.state || !st.stateChanges) return false;
  const init = st.initializeTileState;
  const coalesce = st.coalesceChanges;
  /** 層 → 建物番号（数）→ 建物の cid。状態が付いたものを足していく */
  const indexes = new Map<string, Map<number, string[]>>();
  const known = new Map<string, Set<string>>();
  const add = (layer: string, ids: Iterable<string>) => {
    let ix = indexes.get(layer);
    let k = known.get(layer);
    if (!ix) indexes.set(layer, (ix = new Map()));
    if (!k) known.set(layer, (k = new Set()));
    for (const id of ids) {
      if (k.has(id)) continue;
      k.add(id);
      const n = numericId(id);
      const cur = ix.get(n);
      if (cur) cur.push(id);
      else ix.set(n, [id]);
    }
  };
  for (const l in st.state) add(l, Object.keys(st.state[l]));

  st.initializeTileState = function (tile, style) {
    const states: ForTile = {};
    for (const layer in this.state) {
      const s = this.state[layer];
      const list = statesForTile(tile, layer, indexes.get(layer) ?? new Map(), (id) => s[id]);
      if (!list) return init.call(this, tile, style);
      states[layer] = list;
    }
    tile.setFeatureState(states, style, this.revision);
  };
  st.coalesceChanges = function (inView, style) {
    for (const l in this.stateChanges) add(l, Object.keys(this.stateChanges[l]));
    if (typeof inView.getAllTiles !== "function") return coalesce.call(this, inView, style);
    // まとめて多くの建物が変わったとき（高さのデータが届いたときなど）も、タイルごとに、そこにある建物だけを渡す
    const narrowed = {
      setFeatureState: (states: ForTile, sty: unknown, revision: number) => {
        if (Object.values(states).every((a) => a.length < MANY)) return inView.setFeatureState(states, sty, revision);
        const changed = new Map(Object.entries(states).map(([l, a]) => [l, new Map(a.map((x) => [x.id, x.state]))]));
        for (const tile of inView.getAllTiles()) {
          const mine: ForTile = {};
          for (const [l, m] of changed) mine[l] = statesForTile(tile, l, indexes.get(l) ?? new Map(), (id) => m.get(id)) ?? states[l];
          tile.setFeatureState(mine, sty, revision);
        }
      },
    };
    coalesce.call(this, narrowed as InView, style);
  };
  return true;
}
