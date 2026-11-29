import { describe, expect, it } from "vitest";
import { facilityDisplayName, facilityIndex } from "../src/data/facilities";
import type { HintItem } from "../src/domain/hints";
import { facilityItems, SIBLING_FLAG } from "../src/domain/siblings";

const item = (role: string, company: string, flags: string[] = []): HintItem => ({ key: `${role}-${company}`, role, role_label: role, company, company_wikidata: "", valid_from: null, valid_to: null, reference_urls: [], flags });

describe("広い施設を1つにまとめる", () => {
  const idx = facilityIndex([{ id: "f:way/1", name: "東京海洋大学", kind: "大学", members: ["way/1", "way/2", "way/3"], separate: ["way/3"] }]);
  it("棟から施設を引ける。役割の違う棟（体育館など）は分け合う棟に入れない", () => {
    expect(idx.get("way/2")?.core).toEqual(["way/1", "way/2"]);
    expect(idx.get("way/3")?.isSeparate).toBe(true);
  });
  it("名前は施設にそろえる（役割の違う棟は「施設名（棟の名前）」）", () => {
    expect(facilityDisplayName(idx.get("way/2")!, null)).toBe("東京海洋大学");
    expect(facilityDisplayName(idx.get("way/2")!, "ローソンが入る建物")).toBe("東京海洋大学");
    expect(facilityDisplayName(idx.get("way/1")!, "東京海洋大学 1号館")).toBe("東京海洋大学 1号館");
    expect(facilityDisplayName(idx.get("way/3")!, "体育館")).toBe("東京海洋大学（体育館）");
  });
  it("同じ施設のほかの棟から、ない役割の会社だけ写す（印付き）", () => {
    const got = facilityItems({ cid: "way/2", items: [item("owner", "国")] }, [{ cid: "way/1", b: { building_label: "x", wikidata_item: "", lng: 0, lat: 0, items: [item("owner", "別"), item("designer", "日建設計")] } }]);
    expect(got.map((i) => `${i.role}:${i.company}`)).toEqual(["designer:日建設計"]);
    expect(got[0].flags).toContain(SIBLING_FLAG);
  });
});
