import { describe, expect, it } from "vitest";
import { facilityBaseName } from "../src/data/facilities";
import { groundAt, groundsFrom, inGround } from "../src/map/grounds";
import { filterPoiOnly } from "../src/pages/AdminPoiOnly";

const sq = (x0: number, y0: number, x1: number, y1: number) => ({ type: "Polygon", coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] });

describe("広い敷地の中の建物をまとめる", () => {
  const grounds = groundsFrom([
    // 皇居（公園の層・タイルで2つに切れている）
    { layer: "park", f: { id: 1, properties: { class: "park", name: "皇居" }, geometry: sq(139.745, 35.68, 139.75, 35.69) } },
    { layer: "park", f: { id: 1, properties: { class: "park", name: "皇居" }, geometry: sq(139.75, 35.68, 139.76, 35.69) } },
    // 中の病院の敷地（名前なし）
    { layer: "landuse", f: { id: 2, properties: { class: "hospital" }, geometry: sq(139.751, 35.681, 139.752, 35.682) } },
    // 住宅地はまとめない
    { layer: "landuse", f: { id: 3, properties: { class: "residential" }, geometry: sq(139.7, 35.6, 139.8, 35.7) } },
  ]);
  it("タイルで切れた敷地も1つ。住宅地は入れない", () => {
    expect(grounds.map((g) => g.id).sort()).toEqual(["landuse:2", "park:1"]);
    expect(inGround([139.755, 35.685], grounds.find((g) => g.id === "park:1")!)).toBe(true);
  });
  it("重なっていれば小さいほう（公園の中の病院なら病院）", () => {
    expect(groundAt([139.7515, 35.6815], grounds)?.id).toBe("landuse:2");
    expect(groundAt([139.748, 35.685], grounds)?.name).toBe("皇居");
    expect(groundAt([139.71, 35.61], grounds)).toBeNull();
  });
  it("名前のない敷地は、中の建物の名前から施設名を取る", () => {
    expect(facilityBaseName("名古屋掖済会病院 入院棟")).toBe("名古屋掖済会病院");
    expect(facilityBaseName("ローソンが入る建物")).toBeNull();
  });
});

describe("管理ページの「名前のない建物」", () => {
  it("名前を反映した建物は外し、呼び名と中の施設の数でしぼる", () => {
    const rows: [string, string, number, number | null, number | null][] = [
      ["way/1", "ローソンが入る建物", 1, null, null],
      ["way/2", "ローソン・ドトールが入る建物", 2, null, null],
      ["way/3", "セブン-イレブンが入る建物", 1, null, null],
    ];
    expect(filterPoiOnly(rows, new Set(["way/1"]), "ローソン", 1).map((r) => r[0])).toEqual(["way/2"]);
    expect(filterPoiOnly(rows, new Set(), "", 2).map((r) => r[0])).toEqual(["way/2"]);
  });
});
