import { describe, expect, it } from "vitest";
import type { HintBuilding, HintItem } from "../src/domain/hints";
import { baseBuildingName, siblingIndex, siblingItems, SIBLING_FLAG } from "../src/domain/siblings";

const item = (role: string, company: string, flags: string[] = []): HintItem => ({ key: `${role}-${company}`, role, role_label: role, company, company_wikidata: "", valid_from: null, valid_to: null, reference_urls: [], flags });
const bld = (name: string, lng: number, lat: number, items: HintItem[]): HintBuilding => ({ building_label: name, wikidata_item: "", lng, lat, items });

describe("同じ名前の別の棟", () => {
  it("合同庁舎の号館どうしは別の建物。同じ号館の本館・別館は同じ", () => {
    expect(baseBuildingName("大阪合同庁舎1号館")).not.toBe(baseBuildingName("大阪合同庁舎3号館"));
    expect(baseBuildingName("大阪合同庁舎2号館本館")).toBe(baseBuildingName("大阪合同庁舎2号館別館"));
  });
  it("棟の違い（L棟・N棟・タワー棟・本館・イースト）を外して比べる。ふつうの名前はそのまま", () => {
    expect(baseBuildingName("M.M.タワーズ フォレシス L棟")).toBe(baseBuildingName("M.M.タワーズ フォレシス R棟"));
    expect(baseBuildingName("ルネッサンスシティN棟")).toBe("ルネッサンスシティ");
    expect(baseBuildingName("ミッドオアシスタワーズタワー棟")).toBe("ミッドオアシスタワーズ");
    expect(baseBuildingName("横浜美術館")).toBe("横浜美術館");
    expect(baseBuildingName("大手町タワー")).toBe("大手町タワー");
    // 歴史的建造物（旧○○）は名前が似ていても別の建物
    expect(baseBuildingName("旧居留地十五番館")).toBe("");
  });
  it("ない役割だけ近くの棟から写し、印を付ける。あるもの・テナント・遠くの同名は使わない", () => {
    const all = {
      "way/1": bld("M.M.タワーズ フォレシス L棟", 139.6306, 35.4607, [item("developer", "三菱地所"), item("property_manager", "三菱地所コミュニティ"), item("operator", "テナントA", ["特定テナント等事業者"])]),
      "way/9": bld("M.M.タワーズ フォレシス L棟", 135.5, 34.7, [item("owner", "遠くの会社")]),
    };
    const idx = siblingIndex(all);
    const got = siblingItems({ cid: "way/2", name: "M.M.タワーズ フォレシス R棟", lng: 139.6312, lat: 35.461, items: [item("property_manager", "別の管理会社")] }, idx);
    expect(got.map((i) => `${i.role}:${i.company}`)).toEqual(["developer:三菱地所"]);
    expect(got[0].flags).toContain(SIBLING_FLAG);
  });
});
