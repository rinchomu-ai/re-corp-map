import { describe, expect, it } from "vitest";
import { overrideRows } from "../functions/api/admin-reports";
import { rankCompanyEntries } from "../src/components/Hints";
import { validateReport } from "../src/components/ReportIssue";
import { applyCompanyOverrides } from "../src/data/overrides";
import type { HintItem } from "../src/domain/hints";
import { formatPeriod, isEnded, normalizePeriod } from "../src/domain/period";

const it_ = (role: string, company: string, p: Partial<HintItem> = {}): HintItem => ({ key: `${role}-${company}`, role, role_label: role, company, company_wikidata: "", valid_from: null, valid_to: null, reference_urls: [], flags: [], ...p });
const NOW = new Date("2026-11-30T00:00:00+09:00");

describe("期間の書き方はどの建物でも同じ", () => {
  it("いつからだけ・いつまでだけ・両方", () => {
    expect(formatPeriod("2019", null)).toBe("2019年から");
    expect(formatPeriod(null, "2019-03")).toBe("2019年3月まで");
    expect(formatPeriod("1989", "2019-03-31")).toBe("1989年〜2019年3月");
    expect(formatPeriod(null, null)).toBe("");
  });
  it("入力は 2019 か 2019-04 にそろえる（全角・月1けたも可、変な値は捨てる）", () => {
    expect(normalizePeriod("２０１９")).toBe("2019");
    expect(normalizePeriod("2019-4")).toBe("2019-04");
    expect(normalizePeriod("2019-13")).toBeNull();
    expect(normalizePeriod("19")).toBeNull();
  });
  it("いつまでが過ぎていれば以前の会社", () => {
    expect(isEnded("2019", NOW)).toBe(true);
    expect(isEnded("2026", NOW)).toBe(false);
    expect(isEnded(null, NOW)).toBe(false);
  });
});

describe("「○年までは A、○年からは B」", () => {
  it("今の会社を先に、期間が終わった会社はあと（以前）", () => {
    const e = rankCompanyEntries([it_("owner", "沖電気工業", { source: "official_site", valid_to: "2019" }), it_("owner", "東急リート", { source: "research", valid_from: "2019" })], NOW);
    expect(e).toEqual([
      { name: "東急リート", period: "2019年から", ended: false },
      { name: "沖電気工業", period: "2019年まで", ended: true },
    ]);
  });
  it("指摘で反映した期間が会社に付く（名前はそのままで期間だけでも）", () => {
    const items = applyCompanyOverrides([it_("owner", "沖電気工業")], [
      { id: 1, building_key: "way/1", field: "company", role: "owner", action: "change", before: "沖電気工業", after: "沖電気工業", valid_to: "2019" },
      { id: 2, building_key: "way/1", field: "company", role: "owner", action: "add", before: null, after: "東急リート", valid_from: "2019" },
    ]);
    expect(items.map((i) => [i.company, i.valid_from, i.valid_to])).toEqual([
      ["沖電気工業", null, "2019"],
      ["東急リート", "2019", null],
    ]);
  });
  it("送るとき：期間は西暦4けた、いつからがいつまでより後はだめ", () => {
    expect(validateReport([{ field: "company", role: "owner", action: "add", after: "A", valid_from: "19" }], "")).not.toBeNull();
    expect(validateReport([{ field: "company", role: "owner", action: "add", after: "A", valid_from: "2020", valid_to: "2019" }], "")).not.toBeNull();
    expect(validateReport([{ field: "company", role: "owner", action: "add", after: "A", valid_from: "2019-04" }], "")).toBeNull();
  });
  it("反映するとき：期間も上書きの表に書く（会社以外・削除には付けない）", () => {
    const rows = overrideRows("osm:way/1", 9, [
      { field: "company", role: "owner", action: "add", after: "東急リート", valid_from: "2019-4" },
      { field: "company", role: "owner", action: "remove", before: "X", valid_to: "2019" },
      { field: "name", action: "change", after: "OKI芝浦オフィス", valid_from: "2019" },
    ]);
    expect(rows.map((r) => [r.valid_from, r.valid_to])).toEqual([
      ["2019-04", null],
      [null, null],
      [null, null],
    ]);
  });
});
