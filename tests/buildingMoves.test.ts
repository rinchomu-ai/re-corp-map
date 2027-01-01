import { describe, expect, it } from "vitest";
import { applyBuildingMoves } from "../src/domain/buildingMoves";

const item = (role: string, company: string, url = "https://example.com/a") => ({ role, company, reference_urls: [url], flags: [] });
const at = { lng: 139.7, lat: 35.7 };

describe("違う棟に付いた情報を正しい棟へ移す", () => {
  it("名前が同じときだけ移し、移した先の同じ会社はまとめる", () => {
    const h = {
      "way/1": { building_label: "クリオ 文京", ...at, items: [item("owner", "A投資法人"), item("tenant", "B店")] },
      "way/2": { building_label: null, ...at, items: [item("owner", "A投資法人", "https://example.com/b")] },
      "way/3": { building_label: "別のビル", ...at, items: [item("owner", "C")] },
    };
    const r = applyBuildingMoves(h as never, [
      { from: "way/1", to: "way/2", name: "クリオ文京", ...at },
      { from: "way/3", to: "way/4", name: "クリオ文京", ...at },
    ]);
    expect(r).toEqual({ moved: 1, skipped: 1 });
    expect(h["way/1"]).toBeUndefined();
    expect(h["way/2"].building_label).toBe("クリオ 文京");
    expect(h["way/2"].items.map((i) => i.company)).toEqual(["A投資法人", "B店"]);
    expect(h["way/2"].items[0].reference_urls).toHaveLength(2);
    expect(h["way/3"].items).toHaveLength(1);
  });
  it("推定で移したものには断り書きを付け、もとの情報は変えない", () => {
    const src = item("general_contractor", "施工社");
    const h = { a: { building_label: "甲", ...at, items: [src] } } as Record<string, { building_label: string; lng: number; lat: number; items: ReturnType<typeof item>[] }>;
    applyBuildingMoves(h as never, [{ from: "a", to: "b", name: "甲", ...at, flag: "結び直した・未確認" }]);
    expect(h.b.items[0].flags).toEqual(["結び直した・未確認"]);
    expect(src.flags).toEqual([]);
  });
  it("A→B、B→C と続いても混ざらない", () => {
    const h: Record<string, { building_label: string; lng: number; lat: number; items: ReturnType<typeof item>[] }> = {
      a: { building_label: "甲", ...at, items: [item("owner", "甲社")] },
      b: { building_label: "乙", ...at, items: [item("owner", "乙社")] },
    };
    applyBuildingMoves(h as never, [
      { from: "a", to: "b", name: "甲", ...at },
      { from: "b", to: "c", name: "乙", ...at },
    ]);
    expect(h.b.items.map((i) => i.company)).toEqual(["甲社"]);
    expect(h.c.items.map((i) => i.company)).toEqual(["乙社"]);
  });
});
