import { describe, expect, it } from "vitest";
import { reasonLines, searchedOf } from "../src/domain/unknownReasons";
import { overrideRows } from "../functions/api/admin-reports";

const base = { roles: new Set<string>(), hasName: true, written: [], searched: null };
describe("わからない理由", () => {
  it("調べていないものと、調べて見つからないものを分ける", () => {
    expect(reasonLines(base)).toEqual(["この建物はまだ調べていません"]);
    expect(reasonLines({ ...base, hasName: false })[0]).toContain("名前が公開データになく");
    expect(reasonLines({ ...base, searched: [202611, []] })[0]).toContain("見つかりませんでした（2026年11月）");
  });
  it("会社があれば、見つからなかった役割だけを書く", () => {
    expect(reasonLines({ ...base, roles: new Set(["owner"]) })).toEqual([]);
    expect(reasonLines({ ...base, roles: new Set(["owner"]), searched: [202612, ["owner", "general_contractor"]] })).toEqual(["施工会社は、公開資料を調べましたが見つかりませんでした（2026年12月）"]);
  });
  it("書かれた理由を優先する", () => expect(reasonLines({ ...base, written: ["個人の所有"] })).toEqual(["個人の所有"]));
  it("調べた形跡がない記録は「調べた」にしない", () => {
    expect(searchedOf({ checked_at: "2026-12-02", unknown: [], relations: [] })).toBeNull();
    expect(searchedOf({ checked_at: "2026-11-09", unknown: [], relations: [], memo: "「X 施工」で検索したが確認できず" })).toEqual([202611, []]);
  });
  it("指摘の理由は note として反映し、理由以外の note は受け取らない", () => {
    const c = { field: "note", action: "add", after: "わからない理由：個人の所有" } as never;
    expect(overrideRows("way/1", 1, [c])[0]).toMatchObject({ field: "note", after: "わからない理由：個人の所有" });
    expect(overrideRows("way/1", 1, [{ field: "note", action: "add", after: "べつの文" } as never])).toEqual([]);
  });
});
