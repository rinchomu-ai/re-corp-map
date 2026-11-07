import { describe, expect, it } from "vitest";
import { cleanTitle } from "../scripts/ingest/gc-works";

describe("ゼネコンの施工実績名の整形", () => {
  it("工事名の語尾・括弧を除いて建物名にする", () => {
    expect(cleanTitle("（仮称）渋谷二丁目計画新築工事")).toBe("渋谷二丁目計画");
    expect(cleanTitle("麻布台ヒルズ（森JPタワー）")).toBe("麻布台ヒルズ");
    expect(cleanTitle("オアシス21")).toBe("オアシス21");
    expect(cleanTitle("新宿センタービル建設工事")).toBe("新宿センタービル");
  });
});
