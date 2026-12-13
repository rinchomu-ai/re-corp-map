import { describe, expect, it } from "vitest";
import { applyBuildingGroups, GROUP_FLAG } from "../src/domain/buildingGroups";
import { differsOnlyBySerial, sameNameKey } from "../scripts/groups/build-groups";

const H = (c: string) => ({ building_label: "X", wikidata_item: "Q1", lng: 1, lat: 2, items: [{ role: "owner", company: c, flags: [] }] });
const g = (ids: string[]) => ({ id: ids[0], name: "X", members: ids.map((cid) => ({ cid, name: "X", lng: 3, lat: 4 })) });
describe("applyBuildingGroups", () => {
  it("情報のない部分にだけコピーし、印を付ける", () => {
    const h: Record<string, never> = { a: H("A社") } as never;
    const r = applyBuildingGroups(h, [g(["a", "b"])]);
    expect(r.filled).toBe(1);
    expect((h as never as Record<string, ReturnType<typeof H>>).b.items[0].flags).toContain(GROUP_FLAG);
  });
  it("既にある情報は変えない・食い違うグループは広げない", () => {
    const h = { a: H("A社"), b: H("B社") } as never;
    const r = applyBuildingGroups(h, [g(["a", "b", "c"])]);
    expect(r).toEqual({ filled: 0, conflicts: 1 });
    expect((h as Record<string, unknown>).c).toBeUndefined();
  });
});
describe("名前の判定", () => {
  it("記号・全半角の違いは同じ、短すぎる名前は対象外", () => {
    expect(sameNameKey("ＡＢＣ・ビル")).toBe(sameNameKey("abc ビル"));
    expect(sameNameKey("駅")).toBeNull();
  });
  it("末尾1字だけ違う名前は別の建物", () => {
    expect(differsOnlyBySerial("良川ビルⅤ", "良川ビルⅥ")).toBe(true);
    expect(differsOnlyBySerial("A棟", "A棟")).toBe(false);
  });
});

import { unnamedParts, type Review } from "../scripts/groups/build-groups";
describe("unnamedParts（無名の足元・屋根）", () => {
  const v = (o: Partial<Review>): Review => ({ kind: "真上に重なる", informed: "a", informedName: "塔", other: "b", otherName: null, sharedM: 5, distM: 0, lng: 1, lat: 2, aH: 100, bH: null, ...o });
  it("真上に重なる無名の形を入れる。本体より高いものは入れない", () => {
    expect(unnamedParts([v({})])[0].members.map((m) => m.cid)).toEqual(["a", "b"]);
    expect(unnamedParts([v({ bH: 150 })])).toEqual([]);
  });
  it("2つの建物に当てはまる形は入れない", () => {
    expect(unnamedParts([v({}), v({ informed: "c" })])).toEqual([]);
  });
});
