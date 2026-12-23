import { afterEach, describe, expect, it } from "vitest";
import { isTestVisit } from "../src/plan/testVisit";

const at = (hostname: string, search = "") => isTestVisit({ hostname, search }, false);
afterEach(() => localStorage.clear());

describe("確認作業の閲覧は人数に数えない", () => {
  it("本番のお客さんは数える", () => {
    for (const h of ["fudousanmap.pages.dev", "re-corp-map.pages.dev", "example.com"]) expect(at(h)).toBe(false);
  });
  it("確認用サーバー・公開ごとの確認用アドレス・自動操作は数えない", () => {
    for (const h of ["localhost", "127.0.0.1", "[::1]", "b72e32ce.fudousanmap.pages.dev"]) expect(at(h)).toBe(true);
    expect(isTestVisit({ hostname: "fudousanmap.pages.dev", search: "" }, true)).toBe(true);
  });
  it("?nocount=1 で印が付き、次からも数えない。?nocount=0 で戻る", () => {
    expect(at("fudousanmap.pages.dev", "?nocount=1")).toBe(true);
    expect(at("fudousanmap.pages.dev")).toBe(true);
    expect(at("fudousanmap.pages.dev", "?nocount=0")).toBe(false);
    expect(at("fudousanmap.pages.dev")).toBe(false);
  });
});
