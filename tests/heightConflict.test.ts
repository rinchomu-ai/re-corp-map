import { describe, expect, it } from "vitest";
import { classifyConflict, type HeightSources } from "../src/domain/heightConflict";
import { overridesForCheck } from "../functions/api/admin-checks";
import { pendingConflicts, suggestedLevels, type HeightConflictItem } from "../src/pages/AdminHeightConflicts";

const S = (o: Partial<HeightSources>): HeightSources => ({ plateau: null, osmHeight: null, osmLevels: null, textHeight: null, textLevels: null, wdLevels: null, ...o });

describe("階数と高さの矛盾（2026-12-09）", () => {
  it("実測4mで9階は低すぎ。階数が2つの出どころで一致なら自動で直す", () => {
    expect(classifyConflict(S({ plateau: 4, osmLevels: 9, textLevels: 9 }))).toMatchObject({ kind: "plateau_low", autoFix: true });
  });
  it("階数が1つの出どころだけなら管理者が決める", () => {
    expect(classifyConflict(S({ plateau: 15, osmLevels: 9 }))).toMatchObject({ kind: "plateau_low", autoFix: false });
  });
  it("階数が1つでも、1階あたり1.5m未満なら自動で直す", () => {
    expect(classifyConflict(S({ plateau: 4.7, osmLevels: 43 }))?.autoFix).toBe(true);
    expect(classifyConflict(S({ plateau: 4.7, osmHeight: 5, osmLevels: 43 }))?.autoFix).toBe(false);
  });
  it("OSM の高さが階数と合っていれば自動で直す", () => {
    expect(classifyConflict(S({ plateau: 4, osmHeight: 30, osmLevels: 9 }))?.autoFix).toBe(true);
  });
  it("普通の建物・階数2以下・階数100超は矛盾にしない", () => {
    expect(classifyConflict(S({ plateau: 30, osmLevels: 9 }))).toBeNull();
    expect(classifyConflict(S({ plateau: 4, osmLevels: 2 }))).toBeNull();
    expect(classifyConflict(S({ plateau: 31, osmLevels: 12345 }))).toBeNull();
  });
  it("高すぎは自動で直さない", () => {
    expect(classifyConflict(S({ plateau: 100, osmLevels: 5 }))).toMatchObject({ kind: "plateau_high", autoFix: false });
  });
});

describe("高さの矛盾を管理者が直す", () => {
  const base = { building_key: "osm:way/1", role: "height", company: "矛盾" };
  it("○ は何も書かず、「高さ/階数」で直すと高さと階数の行を書く", () => {
    expect(overridesForCheck({ ...base, verdict: "ok" })).toEqual([]);
    const r = overridesForCheck({ ...base, verdict: "fixed", fix: { company: "29.7/9" } });
    expect(r.map((x) => [x.field, x.after])).toEqual([["height", "29.7"], ["levels", "9"]]);
    expect(overridesForCheck({ ...base, verdict: "fixed", fix: { company: "abc" } })).toEqual([]);
  });
  it("確かめた建物は一覧から外し、階数は多い値を提案する", () => {
    const it1 = { cid: "way/1", osmLevels: 9, textLevels: 9, wdLevels: 8 } as HeightConflictItem;
    expect(pendingConflicts([it1], [{ building_key: "way/1", role: "height", company: "矛盾" }])).toEqual([]);
    expect(suggestedLevels(it1)).toBe(9);
  });
});
