import { describe, expect, it } from "vitest";
import { tenureOf } from "../scripts/lib/tenure";

const b = (label: string, flags: string[] = [], company = "x", role = "other") => ({ building_label: label, lng: 139.7, lat: 35.6, items: [{ company, role, flags }] });
describe("tenureOf", () => {
  it("資料の分譲会社は分譲（小文字）", () => expect(tenureOf(b("あ", ["分譲会社（分譲マンション。現在の所有者は各区分所有者）"]))).toBe("s"));
  it("URは賃貸", () => expect(tenureOf(b("あ団地", [], "都市再生機構", "owner"))).toBe("c"));
  it("計画書の事務所はオフィス", () => expect(tenureOf(b("あ", ["主たる用途 事務所"]))).toBe("o"));
  it("手がかりなしは null", () => expect(tenureOf(b("あ"))).toBeNull());
  it("計画書の用途・名前の言葉", () => {
    expect(tenureOf(b("あ", ["主たる用途 医療"]))).toBe("y");
    expect(tenureOf(b("さくら小学校"))).toBe("G");
  });
});
