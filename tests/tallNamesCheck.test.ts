import { describe, expect, it } from "vitest";
import { overridesForCheck } from "../functions/api/admin-checks";
import { groupOverrides, type OverrideRow } from "../src/data/overrides";
import { pendingNames } from "../src/pages/AdminTallNames";

describe("未確認の名前を確かめる（2026-12-06）", () => {
  it("× は名前を外す行、修正は名前を直す行、○ は何も書かない", () => {
    const base = { building_key: "osm:way/1", role: "name", company: "仮ビル" };
    expect(overridesForCheck({ ...base, verdict: "ok" })).toEqual([]);
    expect(overridesForCheck({ ...base, verdict: "wrong" })).toEqual([{ building_key: "way/1", field: "name", role: null, floors: null, report_id: null, action: "remove", before: "仮ビル", after: null }]);
    expect(overridesForCheck({ ...base, verdict: "fixed", fix: { company: "本ビル" } })[0]).toMatchObject({ field: "name", action: "change", before: "仮ビル", after: "本ビル" });
  });
  it("名前を外すと nameRemoved、あとで直せば名前が出る", () => {
    const r = (id: number, action: OverrideRow["action"], after: string | null): OverrideRow => ({ id, building_key: "way/1", field: "name", role: null, action, before: "仮ビル", after });
    expect(groupOverrides([r(1, "remove", null)]).get("way/1")).toMatchObject({ nameRemoved: true, name: undefined });
    expect(groupOverrides([r(1, "remove", null), r(2, "change", "本ビル")]).get("way/1")).toMatchObject({ nameRemoved: false, name: "本ビル" });
  });
  it("確かめた名前は一覧から外す（会社の確かめは関係ない）", () => {
    const list = [
      { cid: "way/1", name: "A", lng: 0, lat: 0, basis: "", sources: [] },
      { cid: "way/2", name: "B", lng: 0, lat: 0, basis: "", sources: [] },
    ];
    expect(pendingNames(list, [{ building_key: "way/1", role: "name", company: "A" }, { building_key: "way/2", role: "owner", company: "B" }]).map((x) => x.cid)).toEqual(["way/2"]);
  });
});

describe("実測の高さは osm: が付いた cid でも引ける（2026-12-06）", () => {
  it("measuredHeightOf は osm: を外して引く", async () => {
    const mod = await import("../src/domain/plateau");
    globalThis.fetch = (async (u: string) => ({ ok: true, json: async () => (String(u).includes("index.json") ? { areas: [{ key: "t", bbox: [0, 0, 1, 1] }] } : { heights: { "way/9": 27.6 } }) })) as never;
    await Promise.all(mod.loadMeasuredHeightsIn([0, 0, 1, 1]));
    expect(mod.measuredHeightOf("osm:way/9")).toBe(27.6);
    expect(mod.measuredHeightOf("way/9")).toBe(27.6);
  });
});
