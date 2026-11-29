import { describe, expect, it } from "vitest";
import { canonicalCompany, companyKey } from "../src/domain/companyName";
import { accuracy, checkKey, sampleCandidates, type Check } from "../src/pages/AdminChecks";
import { overridesForCheck } from "../functions/api/admin-checks";
import type { HintBuilding, HintItem } from "../src/domain/hints";

describe("会社名の書き方違い・支店をまとめる", () => {
  it("地名＋支店・本社などは外し、別の会社はそのまま", () => {
    expect(canonicalCompany("日建設計東京本社")).toBe("日建設計");
    expect(canonicalCompany("鹿島建設東京建築支店")).toBe("鹿島建設");
    expect(canonicalCompany("鴻池組大阪本店")).toBe("鴻池組");
    expect(canonicalCompany("株式会社トーエネック岐阜支店")).toBe("トーエネック");
    expect(canonicalCompany("JR東日本　秋田支社")).toBe("東日本旅客鉄道");
    expect(canonicalCompany("伊東豊雄建築設計事務所")).toBe("伊東豊雄建築設計事務所");
    expect(canonicalCompany("大和証券グループ本社")).toBe("大和証券グループ本社");
    expect(companyKey("東急不動産")).not.toBe(companyKey("東急電鉄"));
    expect(companyKey("日建設計シビル")).not.toBe(companyKey("日建設計"));
    expect(companyKey("ＮＴＴ都市開発")).toBe(companyKey("NTT都市開発株式会社"));
  });
});

const item = (role: string, company: string, p: Partial<HintItem> = {}): HintItem => ({ key: `${role}-${company}`, role, role_label: role, company, company_wikidata: "", valid_from: null, valid_to: null, reference_urls: [], flags: [], ...p });

describe("確かめる", () => {
  const byCid = new Map<string, HintBuilding>([
    ["way/1", { building_label: "A", wikidata_item: "", lng: 0, lat: 0, items: [item("operator", "X", { source: "research" }), item("designer", "Y", { source: "official_site" })] }],
    ["way/2", { building_label: "B", wikidata_item: "", lng: 0, lat: 0, items: [item("owner", "Z", { source: "wikidata", estimated: true })] }],
  ]);
  it("確度の低いものだけ出し、確かめ済みは出さない", () => {
    const all = sampleCandidates(byCid, new Set(), "low", 10, () => 0);
    expect(all.map((c) => c.company).sort()).toEqual(["X", "Z"]);
    const rest = sampleCandidates(byCid, new Set([checkKey("way/1", "operator", "X")]), "low", 10, () => 0);
    expect(rest.map((c) => c.company)).toEqual(["Z"]);
  });
  it("× は表示から外し、修正は役割が変われば消して足す", () => {
    expect(overridesForCheck({ building_key: "osm:way/1", role: "operator", company: "X", verdict: "wrong" })).toEqual([
      { building_key: "way/1", field: "company", report_id: null, role: "operator", action: "remove", before: "X", after: null, floors: null },
    ]);
    const fixed = overridesForCheck({ building_key: "way/1", role: "operator", company: "X", verdict: "fixed", fix: { company: "W", role: "owner" } });
    expect(fixed.map((r) => `${r.action}:${r.role}:${r.after ?? r.before}`)).toEqual(["remove:operator:X", "add:owner:W"]);
    expect(overridesForCheck({ building_key: "way/1", role: "operator", company: "X", verdict: "ok" })).toEqual([]);
  });
  it("正解率は ○ の割合（修正は間違いに数える）", () => {
    const cs: Check[] = [
      { building_key: "a", role: "operator", company: "X", source: "research", estimated: false, verdict: "ok" },
      { building_key: "b", role: "operator", company: "Y", source: "research", estimated: false, verdict: "fixed" },
    ];
    expect(accuracy(cs, (c) => c.source ?? "")).toEqual([{ key: "research", n: 2, ok: 1, rate: 0.5 }]);
  });
});
