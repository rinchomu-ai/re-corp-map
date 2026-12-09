import { describe, expect, it } from "vitest";
import { overridesForCheck } from "../functions/api/admin-checks";
import { pendingHeld, type HeldRow } from "../src/pages/AdminHeld";

describe("保留の関係を採用・却下する（2026-12-09）", () => {
  const base = { building_key: "osm:way/1", role: "hold:general_contractor", company: "高木建設" };
  it("採用は役割に会社を足す行、却下は何も書かない", () => {
    expect(overridesForCheck({ ...base, verdict: "ok" })).toEqual([{ building_key: "way/1", field: "company", report_id: null, role: "general_contractor", action: "add", before: null, after: "高木建設", floors: null }]);
    expect(overridesForCheck({ ...base, verdict: "wrong" })).toEqual([]);
    expect(overridesForCheck({ ...base, role: "hold:bogus", verdict: "ok" })).toEqual([]);
  });
  it("決めた提案は一覧から外れ、全部決めた建物は消える", () => {
    const row = (cid: string): HeldRow => ({ cid, name: "A", kinds: [], reasons: [], where: "", lng: null, lat: null, levels: null, height: null, existing: [], proposed: [{ role: "general_contractor", company: "高木建設", source_url: null }, { role: "developer", company: "X", source_url: null }] });
    const out = pendingHeld([row("way/1"), row("way/2")], [{ building_key: "way/1", role: "hold:general_contractor", company: "高木建設" }, { building_key: "way/2", role: "hold:general_contractor", company: "高木建設" }, { building_key: "way/2", role: "hold:developer", company: "X" }]);
    expect(out.map((h) => [h.cid, h.proposed.length])).toEqual([["way/1", 1]]);
  });
});
