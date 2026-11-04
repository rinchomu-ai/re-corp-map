import { describe, expect, it } from "vitest";
import { isTappableCandidate } from "../src/domain/candidateRules";

const t = (o: Partial<{ building: string | null; name: string | null; height: number | null; levels: number | null }>) => ({
  building: "yes",
  name: null,
  height: null,
  levels: null,
  ...o,
});

describe("建物候補としてタップできる条件", () => {
  it("種類不明・低層・無名の建物（一般住宅の大半）は対象外", () => {
    expect(isTappableCandidate(t({}))).toBe(false);
    expect(isTappableCandidate(t({ levels: 2 }))).toBe(false);
  });
  it("戸建て住宅は名前があっても対象外", () => {
    expect(isTappableCandidate(t({ building: "house", name: "山田邸" }))).toBe(false);
  });
  it("住宅タグでも高層（5階以上・15m以上）は対象", () => {
    expect(isTappableCandidate(t({ building: "residential", levels: 30 }))).toBe(true);
    expect(isTappableCandidate(t({ building: "residential", height: 20 }))).toBe(true);
  });
  it("学校・寺社などは規模によらず対象外", () => {
    expect(isTappableCandidate(t({ building: "school", levels: 6, name: "第一中学校" }))).toBe(false);
    expect(isTappableCandidate(t({ building: "temple", name: "某寺" }))).toBe(false);
  });
  it("商業系タグは規模によらず対象", () => {
    expect(isTappableCandidate(t({ building: "retail" }))).toBe(true);
    expect(isTappableCandidate(t({ building: "office", levels: 2 }))).toBe(true);
  });
  it("種類不明でも中高層または名前があれば対象", () => {
    expect(isTappableCandidate(t({ levels: 5 }))).toBe(true);
    expect(isTappableCandidate(t({ height: 15 }))).toBe(true);
    expect(isTappableCandidate(t({ name: "サンプルビル" }))).toBe(true);
    expect(isTappableCandidate(t({ name: "  " }))).toBe(false);
  });
});

import { createExpression } from "@maplibre/maplibre-gl-style-spec";
import { tappableExpression } from "../src/domain/candidateRules";

describe("地図描画式と判定関数の一致", () => {
  const exp = createExpression(tappableExpression() as never, { type: "boolean" } as never);
  it("式が有効", () => expect(exp.result).toBe("success"));
  const samples = [
    t({}),
    t({ levels: 2 }),
    t({ building: "house", name: "山田邸" }),
    t({ building: "residential", levels: 30 }),
    t({ building: "school", levels: 6, name: "中学校" }),
    t({ building: "retail" }),
    t({ height: 15 }),
    t({ name: "サンプルビル" }),
    t({ building: null, name: null }),
  ];
  it.each(samples.map((s) => [JSON.stringify(s), s]))("%s", (_l, s) => {
    if (exp.result !== "success") throw new Error("invalid");
    const props = Object.fromEntries(Object.entries(s).filter(([, v]) => v !== null));
    const got = exp.value.evaluate({ zoom: 14 } as never, { properties: props, type: "Polygon" } as never);
    expect(got).toBe(isTappableCandidate(s));
  });
});
