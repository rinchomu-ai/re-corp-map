import { describe, expect, it } from "vitest";
import { applyCompanyOverrides, groupOverrides, type OverrideRow } from "../src/data/overrides";
import { endOfNextMonthJst, isWholeApply, overrideRows, REWARD_COUNT } from "../functions/api/admin-reports";
import { ipLimit } from "../functions/api/guest-view";
import { REWARD_COUNT as UI_REWARD, validateReport } from "../src/components/ReportIssue";
import type { HintItem } from "../src/domain/hints";

const item = (role: string, company: string): HintItem => ({ key: `${role}-${company}`, role, role_label: role, company, company_wikidata: "", valid_from: null, valid_to: null, reference_urls: [], flags: [] });
const row = (id: number, p: Partial<OverrideRow>): OverrideRow => ({ id, building_key: "way/1", field: "company", role: "general_contractor", action: "change", before: null, after: null, ...p });

describe("反映した修正を表示に重ねる", () => {
  it("会社の変更・追加・削除", () => {
    const items = [item("general_contractor", "A建設"), item("owner", "B不動産")];
    const out = applyCompanyOverrides(items, [
      row(1, { action: "change", before: "A建設", after: "C建設" }),
      row(2, { action: "add", role: "designer", after: "D設計" }),
      row(3, { action: "remove", role: "owner", before: "B不動産" }),
    ]);
    expect(out.map((i) => `${i.role}:${i.company}`)).toEqual(["general_contractor:C建設", "designer:D設計"]);
  });
  it("あとから反映した建物名が優先され、osm: の有無は同じ建物とみなす", () => {
    const m = groupOverrides([
      row(1, { field: "name", action: "change", after: "旧名", building_key: "osm:way/1" }),
      row(2, { field: "name", action: "change", after: "新名" }),
      row(3, { field: "completion_year", action: "add", after: "2003年" }),
    ]);
    expect(m.get("way/1")).toMatchObject({ name: "新名", completion_year: "2003年" });
  });
});

describe("管理ページの反映", () => {
  const changes = [
    { field: "name" as const, action: "change" as const, before: "旧", after: "新" },
    { field: "company" as const, role: "owner", action: "remove" as const, before: "B不動産", after: null },
    { field: "company" as const, role: "designer", action: "add" as const, before: null, after: "" },
  ];
  it("チェックを外した項目と、修正後が空の項目は反映しない（削除はそのまま）", () => {
    const rows = overrideRows("osm:way/9", 7, [changes[0], { ...changes[1], include: false }, changes[2]]);
    expect(rows).toEqual([{ building_key: "way/9", field: "name", role: null, action: "change", before: "旧", after: "新", floors: null, valid_from: null, valid_to: null, report_id: 7 }]);
  });
  it("送られたままを全部反映なら applied、外した・書き換えたら partial", () => {
    expect(isWholeApply(changes, changes.map((c) => ({ ...c, include: true })))).toBe(true);
    expect(isWholeApply(changes, [{ ...changes[0], after: "別の名前" }, changes[1], changes[2]])).toBe(false);
    expect(isWholeApply(changes, [changes[0], { ...changes[1], include: false }, changes[2]])).toBe(false);
  });
  it("翌月の末日（日本時間）", () => {
    expect(endOfNextMonthJst(Date.UTC(2026, 10, 15))).toBe("2026-12-31");
    expect(endOfNextMonthJst(Date.UTC(2026, 11, 20))).toBe("2027-01-31");
    expect(endOfNextMonthJst(Date.UTC(2027, 0, 10))).toBe("2027-02-28");
  });
  it("翌月無料の件数は画面とサーバーで同じ", () => {
    expect(UI_REWARD).toBe(REWARD_COUNT);
  });
});

describe("未会員の接続元ごとの上限", () => {
  it("既定は未会員の上限×3、guest_ip で変えられる", () => {
    expect(ipLimit(null)).toBe(60);
    expect(ipLimit({ guest: 5 })).toBe(15);
    expect(ipLimit({ guest: 10, guest_ip: 50 })).toBe(50);
  });
});

describe("指摘の入力チェック", () => {
  it("何も選ばず補足もなければ送れない。修正後が空でも送れない。削除だけなら送れる", () => {
    expect(validateReport([], "")).not.toBeNull();
    expect(validateReport([{ field: "name", action: "change", before: "a", after: " " }], "")).not.toBeNull();
    expect(validateReport([{ field: "company", role: "owner", action: "remove", before: "B" }], "")).toBeNull();
    expect(validateReport([], "竣工年が違うと思います")).toBeNull();
  });
});

describe("確実（確認なしですぐ反映）の項目（2026-12-02）", () => {
  it("確実の項目だけを反映し、反映済みの印を付ける。形が正しくない項目は確実でも反映しない", async () => {
    const { splitSure } = await import("../functions/api/admin-reports");
    const { rows, marked, allDone } = splitSure("way/1", 9, [
      { field: "name", action: "change", before: "旧", after: "新ビル", sure: true },
      { field: "completion_year", action: "change", before: null, after: "昔", sure: true },
      { field: "company", role: "owner", action: "add", after: "A不動産" },
    ]);
    expect(rows.map((r) => r.after)).toEqual(["新ビル"]);
    expect(marked.map((c) => !!c.sure_applied)).toEqual([true, false, false]);
    expect(allDone).toBe(false);
  });

  it("反映済みの項目は、管理ページで反映しても二重に書かず、そのまま反映したものとして数える", async () => {
    const { overrideRows, isWholeApply } = await import("../functions/api/admin-reports");
    const changes = [
      { field: "name" as const, action: "change" as const, after: "新ビル", sure_applied: true },
      { field: "levels" as const, action: "change" as const, after: "12" },
    ];
    expect(overrideRows("way/1", 9, changes).map((r) => r.field)).toEqual(["levels"]);
    expect(isWholeApply(changes, changes.map((c) => ({ ...c, include: !c.sure_applied })))).toBe(true);
  });
});

describe("確実の項目の反映は、送った指摘そのものだけ（2026-12-03）", () => {
  it("確実の印・反映済みの印が違っても、送った項目が同じなら同じ指摘とみなせる形にそろえる", async () => {
    const { splitSure } = await import("../functions/api/admin-reports");
    const sent = [{ field: "completion_year" as const, action: "add" as const, after: "2004", sure: true }, { field: "height" as const, action: "add" as const, after: "95", sure: true }];
    const { rows, marked, allDone } = splitSure("way/1", 5, sent);
    expect(rows.map((r) => r.after)).toEqual(["2004", "95"]);
    expect(marked.every((c) => c.sure_applied)).toBe(true);
    expect(allDone).toBe(true);
  });
});

import { validateReport as validateReportSure } from "../src/components/ReportIssue";
describe("詳細欄だけの「確定」", () => {
  it("項目なしで確定と書くと断る", () => {
    expect(validateReportSure([], "確定：日本橋三越本店")).toMatch(/確実/);
    expect(validateReportSure([], "施工は大成建設です")).toBeNull();
  });
});
