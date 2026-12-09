import { beforeEach, describe, expect, it, vi } from "vitest";

const insert = vi.fn();
vi.mock("../src/auth/auth", () => ({
  AUTH_CONFIGURED: true,
  supabase: () => ({
    from: () => ({ insert }),
    auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }), refreshSession: async () => ({}) },
  }),
  useAuth: () => ({ userId: null }),
}));

import { validateReport } from "../src/components/ReportIssue";
import { buildReportRow, nameChange, submitReport, validateBuildingName } from "../src/components/reportSubmit";

describe("建物名の検証", () => {
  it("空・長すぎ・店名や種類だけは弾く", () => {
    expect(validateBuildingName("  ")).not.toBeNull();
    expect(validateBuildingName("あ".repeat(201))).not.toBeNull();
    expect(validateBuildingName("ローソン")).not.toBeNull();
    expect(validateBuildingName("コンビニ")).not.toBeNull();
    expect(validateBuildingName("京橋エドグラン")).toBeNull();
  });
  it("changes は name の add。管理者側だけ sure が付く", () => {
    expect(nameChange(" 京橋エドグラン ", false)).toEqual([{ field: "name", action: "add", before: null, after: "京橋エドグラン" }]);
    expect(nameChange("X", true)[0].sure).toBe(true);
    expect(validateReport(nameChange("京橋エドグラン", true), "")).toBeNull();
  });
});

describe("共通の送信", () => {
  beforeEach(() => {
    insert.mockReset();
    vi.unstubAllGlobals();
  });
  it("行の形（osm: を外す・出典は任意）", () => {
    const row = buildReportRow({ buildingId: "osm:way/1", buildingName: null, changes: nameChange("A", false) });
    expect(row.building_id).toBe("way/1");
    expect(row.source_url).toBeNull();
    expect(row.kind).toBe("edit");
  });
  it("sure なしは保存だけ（反映の呼び出しなし）", async () => {
    insert.mockResolvedValue({ error: null });
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const r = await submitReport({ buildingId: "way/1", buildingName: null, changes: nameChange("A", false) });
    expect(r).toMatchObject({ ok: true, applied: 0, reload: false });
    expect(f).not.toHaveBeenCalled();
  });
  it("sure ありは保存のあと apply_sure で反映", async () => {
    insert.mockResolvedValue({ error: null });
    const f = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ applied: 1 }) });
    vi.stubGlobal("fetch", f);
    const r = await submitReport({ buildingId: "way/1", buildingName: null, changes: nameChange("A", true) });
    expect(r).toMatchObject({ ok: true, applied: 1, sureCount: 1, reload: true });
    expect(JSON.parse(f.mock.calls[0][1].body).action).toBe("apply_sure");
  });
  it("保存に失敗したら ok:false", async () => {
    insert.mockResolvedValue({ error: { message: "boom" } });
    const r = await submitReport({ buildingId: "way/1", buildingName: null, changes: nameChange("A", false) });
    expect(r.ok).toBe(false);
  });
});
