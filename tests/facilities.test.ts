import { describe, expect, it } from "vitest";
import { facilityDisplayName, facilityIndex, unpackFacilities } from "../src/data/facilities";
import { packCids, unpackCids } from "../src/domain/facilityCodec";
// @ts-expect-error 型のない小さな決まりのファイル
import { own } from "../scripts/focus/campus-rules.mjs";
import type { HintItem } from "../src/domain/hints";
import { facilityItems, facilityRoles, mainOperatorSources, SIBLING_FLAG } from "../src/domain/siblings";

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
  it("大学・病院の敷地でまとめた施設は、どの棟でも施設の名前を先に出す", () => {
    const c = facilityIndex([{ id: "c:way/9", name: "岩手大学", kind: "大学", members: ["way/1", "way/2"], separate: [] }]);
    expect(facilityDisplayName(c.get("way/1")!, "理工学部5号館")).toBe("岩手大学（理工学部5号館）");
    expect(facilityDisplayName(c.get("way/2")!, null)).toBe("岩手大学");
    expect(facilityDisplayName(c.get("way/2")!, "岩手大学（敷地内の棟）")).toBe("岩手大学");
  });
  it("大学・病院では、別の棟の施工・設計を写さない（団地は写す）", () => {
    const src = [{ cid: "way/1", b: { building_label: "x", wikidata_item: "", lng: 0, lat: 0, items: [item("operator", "大学"), item("general_contractor", "清水建設")] } }];
    const r = (f: { id: string; kind: string }) => facilityItems({ cid: "way/2", items: [] }, src, facilityRoles(f)).map((i) => i.role);
    expect(r({ id: "c:way/9", kind: "大学" })).toEqual(["operator"]);
    expect(r({ id: "f:way/9", kind: "病院" })).toEqual(["operator"]);
    expect(r({ id: "f:way/9", kind: "団地" })).toEqual(["operator", "general_contractor"]);
  });
  it("大学の敷地の中の別の会社の棟は、ほかの棟に写さない", () => {
    const s = (cid: string, co: string) => ({ cid, b: { building_label: "x", wikidata_item: "", lng: 0, lat: 0, items: [item("operator", co)] } });
    const got = mainOperatorSources([s("way/1", "東京都交通局"), s("way/2", "国立大学法人東京大学"), s("way/3", "東京大学")]);
    expect(got.flatMap((x) => x.b.items.map((i) => i.company))).toEqual(["国立大学法人東京大学"]);
    expect(mainOperatorSources([s("way/1", "甲"), s("way/2", "乙"), s("way/3", "丙")])).toEqual([]);
  });
  it("古い形・知らない形の表が来ても止まらない（ブラウザに残った古いファイル）", () => {
    expect(unpackFacilities({ groups: [] } as never)).toEqual([]);
    expect(unpackFacilities(null)).toEqual([]);
    expect(unpackFacilities({ kinds: ["大学"], packed: [["c:way/1", "岩手大学", 0, "1.1"]] })).toEqual([{ id: "c:way/1", name: "岩手大学", kind: "大学", members: ["way/1", "way/2"], separate: [] }]);
  });
  it("棟の番号を小さく書いて、元に戻せる", () => {
    const a = ["way/100", "way/136", "way/1563938352", "relation/5", "plateau/x-1"];
    expect(unpackCids(packCids(a))).toEqual(a);
  });
  it("大学の敷地の中でも、附属病院・附属学校・銀行は別の施設", () => {
    for (const n of ["長崎総合科学大学附属高等学校", "福岡大学病院本館", "三井住友銀行", "広島大学ひまわり保育園"]) expect(own("大学", "○○大学", n, "yes")).toBe(true);
    for (const n of ["", "附属図書館", "体育館", "学生会館・生協", "共同獣医学部附属動物病院"]) expect(own("大学", "○○大学", n, "yes")).toBe(false);
  });
  it("同じ施設のほかの棟から、ない役割の会社だけ写す（印付き）", () => {
    const got = facilityItems({ cid: "way/2", items: [item("owner", "国")] }, [{ cid: "way/1", b: { building_label: "x", wikidata_item: "", lng: 0, lat: 0, items: [item("owner", "別"), item("designer", "日建設計")] } }]);
    expect(got.map((i) => `${i.role}:${i.company}`)).toEqual(["designer:日建設計"]);
    expect(got[0].flags).toContain(SIBLING_FLAG);
  });
});
