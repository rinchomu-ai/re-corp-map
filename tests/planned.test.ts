import { describe, expect, it } from "vitest";
import { plannedFeatureCollection, plannedHeight, plannedName, type PlannedBuilding } from "../src/domain/planned";
import data from "../data/curated/planned-buildings.json";

const sq: [number, number][] = [[139.76, 35.68], [139.761, 35.68], [139.761, 35.681]];
const b = (o: Partial<PlannedBuilding>): PlannedBuilding => ({ id: "p1", name: "X", polygon: sq, ...o });

describe("計画中の建物", () => {
  it("名前の先頭に（予定）、竣工も（予定）", () => {
    const f = plannedFeatureCollection([b({ completion: "2028年度" })]).features[0];
    expect(f.properties.name).toBe("（予定）X");
    expect(f.properties.completion).toBe("2028年度（予定）");
    expect(plannedName("（予定）X")).toBe("（予定）X");
  });
  it("高さ：高さ > 階数×3.8 > 30", () => {
    expect(plannedHeight({ height: 100, levels: 5 })).toBe(100);
    expect(plannedHeight({ levels: 10 })).toBeCloseTo(38);
    expect(plannedHeight({})).toBe(30);
  });
  it("輪郭を閉じる／replaced_by があれば出さない／不正な形は出さない", () => {
    const fc = plannedFeatureCollection([b({}), b({ id: "p2", replaced_by: "osm:way/1" }), b({ id: "p3", polygon: [[0, 0]] })]);
    expect(fc.features.length).toBe(1);
    const ring = fc.features[0].geometry.coordinates[0];
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });
  it("東京トーチタワーが入っている（出典つき・未確認）", () => {
    const t = (data.buildings as PlannedBuilding[]).find((x) => x.id === "planned-tokyo-torch-tower")!;
    expect(t.height).toBe(385);
    expect(t.source_urls!.length).toBeGreaterThan(0);
    expect(plannedFeatureCollection([t]).features.length).toBe(1);
  });
});

import { plannedNotice } from "../src/domain/planned";
describe("計画中の建物のカード文", () => {
  it("名前・竣工・高さに「予定」が付く", () => {
    const f = plannedFeatureCollection([b({ name: "東京トーチタワー", completion: "2028年度", height: 385, levels: 62 })]).features[0];
    const t = plannedNotice(f.properties);
    expect(t).toContain("（予定）東京トーチタワー");
    expect(t).toContain("2028年度（予定）");
    expect(t).toContain("約385m（予定）");
  });
});

import { plannedSearchPlaces } from "../src/domain/planned";
import { normalizeText } from "../src/domain/search";
describe("計画中の建物の検索", () => {
  it("名前で引け、（予定）付きで返る", () => {
    const fc = plannedFeatureCollection([b({ name: "東京トーチタワー", completion: "2028年度" })]);
    const hit = plannedSearchPlaces(fc, normalizeText, "トーチ");
    expect(hit[0].name).toBe("（予定）東京トーチタワー");
    expect(hit[0].completion).toBe("2028年度（予定）");
    expect(plannedSearchPlaces(fc, normalizeText, "ほげ").length).toBe(0);
  });
});

import { plannedHintEntries } from "../src/domain/planned";
describe("計画中の建物の会社（hints）", () => {
  it("事業者・設計・施工が planned/<id> の関係になる。複数社は分かれる", () => {
    const e = plannedHintEntries([b({ id: "t", name: "T", developer: "京浜急行電鉄・トヨタ自動車", general_contractor: "鹿島建設", designer: "鹿島建設" })]);
    const items = e["planned/t"].items as { role: string; company: string }[];
    expect(items.map((i) => `${i.role}:${i.company}`).sort()).toEqual(["designer:鹿島建設", "developer:トヨタ自動車", "developer:京浜急行電鉄", "general_contractor:鹿島建設"]);
    expect(e["planned/t"].building_label).toBe("（予定）T");
  });
  it("会社がない建物は入れない", () => {
    expect(Object.keys(plannedHintEntries([b({})])).length).toBe(0);
  });
});
