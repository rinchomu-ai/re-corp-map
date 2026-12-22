import { describe, expect, it, vi } from "vitest";
import murmur3 from "murmurhash-js";
import { speedUpTileState, statesForTile } from "../src/map/tileStateSpeedup";

const tileWith = (ids: string[], layer = "building") => ({
  buckets: { b: { layers: [{ sourceLayer: layer }], stateDependentLayers: [{}], programConfigurations: { _featureMap: { ids: ids.map((i) => murmur3(i)), indexed: true } } } },
  setFeatureState: vi.fn(),
});
const mapWith = (st: unknown) => ({ style: { tileManagers: { national: { _state: st } } } }) as never;

describe("タイルごとに、そこにある建物の状態だけを渡す", () => {
  it("タイルにある建物だけを引く（同じ建物が2回あっても1回）", () => {
    const t = tileWith(["way/1", "way/1", "way/2"]);
    const index = new Map([[murmur3("way/1"), ["way/1"]], [murmur3("way/9"), ["way/9"]]]);
    expect(statesForTile(t, "building", index, (id) => ({ id }))).toEqual([{ id: "way/1", state: { id: "way/1" } }]);
  });
  it("あとから付けた状態も、次に届いたタイルに渡る", () => {
    const st = {
      state: { building: {} as Record<string, object> },
      stateChanges: { building: { "way/1": { ph: 30 }, "way/5": { ph: 10 } } } as Record<string, Record<string, object>>,
      revision: 3,
      initializeTileState: vi.fn(),
      coalesceChanges() {
        Object.assign(this.state.building, this.stateChanges.building);
        this.stateChanges = {};
      },
    };
    expect(speedUpTileState(mapWith(st), "national")).toBe(true);
    (st.coalesceChanges as (a: unknown, b: unknown) => void)({ getAllTiles: () => [], setFeatureState: () => {} }, null);
    const t = tileWith(["way/1", "way/2"]);
    st.initializeTileState(t, null);
    expect(t.setFeatureState).toHaveBeenCalledWith({ building: [{ id: "way/1", state: { ph: 30 } }] }, null, 3);
  });
  it("部品の作りが違うときは何もしない", () => {
    expect(speedUpTileState({} as never, "national")).toBe(false);
    expect(speedUpTileState(mapWith({}), "national")).toBe(false);
  });
});
