import { describe, expect, it } from "vitest";
import { isEstateCompany } from "../src/domain/estateCompany";

const o = (estate: number, all: number, isRealEstate = false) => ({ estateBuildings: estate, allBuildings: all, isRealEstate });

describe("不動産会社タブに並べる会社", () => {
  it("名前に不動産業の言葉がある会社は、ほかの業種の言葉があっても不動産会社", () => {
    expect(isEstateCompany("三井不動産", o(10, 20))).toBe(true);
    expect(isEstateCompany("京阪電鉄不動産", o(5, 5))).toBe(true);
    expect(isEstateCompany("大和ハウス工業", o(5, 300))).toBe(true);
    expect(isEstateCompany("東急コミュニティー", o(900, 900))).toBe(true);
  });

  it("鉄道・商社・保険・大学などは不動産会社にしない", () => {
    expect(isEstateCompany("東日本旅客鉄道", o(240, 260))).toBe(false);
    expect(isEstateCompany("住友商事", o(84, 90))).toBe(false);
    expect(isEstateCompany("日本生命保険", o(24, 24))).toBe(false);
    expect(isEstateCompany("日本大学", o(22, 22))).toBe(false);
    expect(isEstateCompany("日立ビルシステム", o(53, 53))).toBe(false);
  });

  it("名前で分からない会社は、分譲・所有・管理が8割以上なら不動産会社", () => {
    expect(isEstateCompany("大京", o(1116, 1116))).toBe(true);
    expect(isEstateCompany("プレサンスコーポレーション", o(109, 110))).toBe(true);
    expect(isEstateCompany("ある運営会社", o(3, 20))).toBe(false);
  });

  it("Wikidata で不動産業とされた会社は不動産会社。分譲・所有・管理の建物がなければ出さない", () => {
    expect(isEstateCompany("ヒューリック", o(1, 10, true))).toBe(true);
    expect(isEstateCompany("三井不動産", o(0, 10, true))).toBe(false);
  });
});
