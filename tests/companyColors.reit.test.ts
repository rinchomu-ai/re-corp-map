import { describe, expect, it } from "vitest";
import { buildingCompanyColor, buildingReitColor, sponsorMajor, MAJOR_COMPANIES, OTHER_COMPANY_COLOR } from "../src/domain/companyColors";
import type { HintBuilding } from "../src/domain/hints";

const color = (key: string) => MAJOR_COMPANIES.find((m) => m.key === key)!.color;
const b = (owner: string): HintBuilding => ({ building_label: "ビル", wikidata_item: "", lng: 0, lat: 0, items: [{ key: "k", role: "owner", role_label: "所有者", company: owner, company_wikidata: "", valid_from: null, valid_to: null, reference_urls: [], flags: [], source: "research" }] }) as never;
const groups: Record<string, string> = { 日本ビルファンド投資法人: "三井不動産系", いちごオフィスリート投資法人: "いちご系", 三井不動産ロジスティクスパーク投資法人: "三井不動産・伊藤忠商事系" };
const g = (n: string) => groups[n];

describe("REITの建物をスポンサーの会社の色で塗る（2026-12-02）", () => {
  it("何系かから大手の会社を探す", () => {
    expect(sponsorMajor("三井不動産系")?.key).toBe("mitsui");
    expect(sponsorMajor("三井不動産・伊藤忠商事系")?.key).toBe("mitsui");
    expect(sponsorMajor("いちご系")).toBeNull();
  });
  it("名前に会社名がないREITも、スポンサーの色。大手でなければピンク", () => {
    expect(buildingReitColor(b("日本ビルファンド投資法人"), g)?.color).toBe(color("mitsui"));
    expect(buildingReitColor(b("いちごオフィスリート投資法人"), g)?.color).toBe(OTHER_COMPANY_COLOR);
    expect(buildingReitColor(b("三井不動産"), g)).toBeNull();
    expect(buildingCompanyColor(b("日本ビルファンド投資法人"), g)?.color).toBe(color("mitsui"));
  });
});

describe("三井系（2026-12-03）", () => {
  it("「三井系（…）」は三井不動産の青", () => {
    expect(sponsorMajor("三井系（三井住友ファイナンス＆リース・ケネディクス）")?.key).toBe("mitsui");
    expect(buildingReitColor(b("KDX不動産投資法人"), () => "三井系（三井住友ファイナンス＆リース・ケネディクス）")?.color).toBe(color("mitsui"));
  });
});
