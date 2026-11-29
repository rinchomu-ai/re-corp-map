import { describe, expect, it } from "vitest";
import { companyKey, rankCompanies, tenantsApart } from "../src/components/Hints";
import { validateReport } from "../src/components/ReportIssue";
import { applyCompanyOverrides } from "../src/data/overrides";
import type { HintBuilding, HintItem } from "../src/domain/hints";

const it_ = (role: string, company: string, p: Partial<HintItem> = {}): HintItem => ({ key: `${role}-${company}`, role, role_label: role, company, company_wikidata: "", valid_from: null, valid_to: null, reference_urls: [], flags: [], ...p });

describe("テナントを運営から外す（全建物）", () => {
  it("計画書で「特定テナント等事業者」とされた会社は入居（テナント）に分ける", () => {
    const b: HintBuilding = {
      building_label: "X",
      wikidata_item: "",
      lng: 0,
      lat: 0,
      items: [
        it_("operator", "三菱地所", { source: "official_site" }),
        it_("operator", "PwC", { source: "research", flags: ["東京都 地球温暖化対策計画書・区分：特定テナント等事業者（事業所＝テナント区画）"] }),
      ],
    };
    const out = tenantsApart(b);
    expect(out.items.map((i) => `${i.role}:${i.company}`)).toEqual(["operator:三菱地所", "tenant:PwC"]);
  });
});

describe("役割ごとに確かな会社を先に、書き方違いはまとめる", () => {
  it("公式サイト > Wikidata > 調査、推定は後ろ。JR とジェイアールは同じ会社", () => {
    const names = rankCompanies([
      it_("operator", "JR東日本ビルディング", { source: "research" }),
      it_("operator", "日本ホテル", { source: "research", estimated: true }),
      it_("operator", "ジェイアール東日本ビルディング", { source: "wikidata" }),
    ]);
    expect(names).toEqual(["ジェイアール東日本ビルディング", "日本ホテル"]);
    expect(companyKey("株式会社JR東日本ビルディング")).toBe(companyKey("ジェイアール東日本ビルディング"));
  });
  it("利用者の指摘で直した会社がいちばん先", () => {
    const items = applyCompanyOverrides([it_("operator", "A", { source: "official_site" })], [{ id: 1, building_key: "way/1", field: "company", role: "operator", action: "add", before: null, after: "B", floors: "22階以上" }]);
    expect(rankCompanies(items)[0]).toBe("B（22階以上）");
  });
});

describe("竣工年・高さ・階数は数字だけ", () => {
  it("数字以外や、ありえない竣工年は送れない", () => {
    expect(validateReport([{ field: "height", action: "add", after: "120m" }], "")).not.toBeNull();
    expect(validateReport([{ field: "completion_year", action: "add", after: "17" }], "")).not.toBeNull();
    expect(validateReport([{ field: "completion_year", action: "add", after: "2017" }], "")).toBeNull();
    expect(validateReport([{ field: "levels", action: "change", before: "20", after: "25" }], "")).toBeNull();
  });
});

import { formatCompletion } from "../src/data/overrides";
describe("竣工年は年だけでも、月まででもよい", () => {
  it("2017 も 2017-04 も送れて、表示は 2017年・2017年4月", () => {
    expect(validateReport([{ field: "completion_year", action: "add", after: "2017-04" }], "")).toBeNull();
    expect(validateReport([{ field: "completion_year", action: "add", after: "2017-13" }], "")).not.toBeNull();
    expect(formatCompletion("2017")).toBe("2017年");
    expect(formatCompletion("2017-04")).toBe("2017年4月");
  });
});
