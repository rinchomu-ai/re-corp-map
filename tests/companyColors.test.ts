import { describe, expect, it } from "vitest";
import { buildingCompanyColor, MAJOR_COMPANIES, majorOf, OTHER_COMPANY_COLOR } from "../src/domain/companyColors";
import type { HintBuilding, HintItem } from "../src/domain/hints";

const item = (role: string, company: string): HintItem => ({
  key: `${role}|${company}`,
  role,
  role_label: role,
  company,
  company_wikidata: "x",
  valid_from: null,
  valid_to: null,
  reference_urls: [],
  flags: [],
});
const b = (...items: HintItem[]): HintBuilding => ({ building_label: "b", wikidata_item: "", lng: 0, lat: 0, items });
const color = (key: string) => MAJOR_COMPANIES.find((m) => m.key === key)!.color;

describe("建物を会社の色で塗る", () => {
  it("大手5社とグループ会社は会社の色", () => {
    expect(majorOf("三菱地所レジデンス")?.key).toBe("mec");
    expect(majorOf("株式会社三井不動産")?.key).toBe("mitsui");
    expect(majorOf("野村不動産マスターファンド投資法人")?.key).toBe("nomura");
    expect(majorOf("三井住友銀行")).toBeNull();
    expect(buildingCompanyColor(b(item("owner", "三菱地所")))?.color).toBe(color("mec"));
  });
  it("所有 → 開発 → 運営の順で決める（施工会社では塗らない）", () => {
    expect(buildingCompanyColor(b(item("operator", "三井不動産"), item("owner", "住友不動産")))?.color).toBe(color("sumitomo"));
    expect(buildingCompanyColor(b(item("general_contractor", "大成建設")))).toBeNull();
  });
  it("色を決めた会社以外の会社はピンク、情報がなければ塗らない", () => {
    expect(buildingCompanyColor(b(item("owner", "NTT都市開発")))?.color).toBe(OTHER_COMPANY_COLOR);
    expect(buildingCompanyColor(b())).toBeNull();
  });
  it("各社の色はそれぞれ違い、その他の会社の色とも違う", () => {
    const cs = MAJOR_COMPANIES.map((m) => m.color);
    expect(new Set([...cs, OTHER_COMPANY_COLOR]).size).toBe(MAJOR_COMPANIES.length + 1);
    expect(majorOf("森トラストリート投資法人")?.key).toBe("moritrust");
    expect(majorOf("東京建物")?.key).toBe("tatemono");
    expect(majorOf("ヒューリック")?.key).toBe("hulic");
  });
  it("JRグループは各社・グループ会社をまとめて1色", () => {
    for (const c of ["東日本旅客鉄道", "九州旅客鉄道", "ＪＲ西日本プロパティーズ", "ジェイアール東日本ビルディング", "JR長崎シティ"])
      expect(majorOf(c)?.key).toBe("jr");
    expect(majorOf("鉄建建設")).toBeNull();
    expect(majorOf("東日本鉄道文化財団")).toBeNull();
  });
});
