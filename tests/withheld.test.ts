import { describe, expect, it } from "vitest";
import { isWithheldUrl } from "../src/domain/withheld";

const d = ["nomu.com", "t23m-navi.jp"];

describe("isWithheldUrl", () => {
  it("ドメインとサブドメインを判定する", () => {
    expect(isWithheldUrl("https://www.nomu.com/mansion/library/id/P1/", d)).toBe(true);
    expect(isWithheldUrl("https://t23m-navi.jp/indexes/d/1", d)).toBe(true);
    expect(isWithheldUrl("https://image.nomu.com/x", d)).toBe(true);
  });
  it("似た名前の別ドメインや公式サイトは対象外", () => {
    expect(isWithheldUrl("https://notnomu.com/x", d)).toBe(false);
    expect(isWithheldUrl("https://ja.wikipedia.org/wiki/x", d)).toBe(false);
    expect(isWithheldUrl("", d)).toBe(false);
    expect(isWithheldUrl("not a url", d)).toBe(false);
  });
});
