import { describe, expect, it } from "vitest";
import { summarize } from "../functions/api/admin-stats";
import { parseHash } from "../src/router";

describe("管理ページの集計", () => {
  const views = [
    { kind: "guest" as const, who: "g1", day: "2026-11-01", n: 3 },
    { kind: "guest" as const, who: "g2", day: "2026-11-01", n: 1 },
    { kind: "member" as const, who: "u-free", day: "2026-11-01", n: 5 },
    { kind: "member" as const, who: "u-paid", day: "2026-11-02", n: 7 },
    { kind: "member" as const, who: "u-paid", day: "2026-10-30", n: 2 },
  ];
  const kindOf = (v: (typeof views)[number]) => (v.kind === "guest" ? "guest" : v.who === "u-paid" ? "paid" : "free") as "guest" | "free" | "paid";

  it("日ごとに、未会員・無料・有料の人数と件数を分ける", () => {
    const byDay = summarize(views, kindOf, (d) => d);
    expect(byDay("2026-11-01")).toEqual({ guest: { people: 2, views: 4 }, free: { people: 1, views: 5 }, paid: { people: 0, views: 0 } });
    expect(byDay("2026-11-02").paid).toEqual({ people: 1, views: 7 });
    expect(byDay("2026-11-03").guest).toEqual({ people: 0, views: 0 });
  });
  it("月ごとにまとめると、同じ人は1人と数える", () => {
    const byMonth = summarize(views, kindOf, (d) => d.slice(0, 7));
    expect(byMonth("2026-11").paid).toEqual({ people: 1, views: 7 });
    expect(byMonth("2026-10").paid).toEqual({ people: 1, views: 2 });
  });
  it("#/admin で管理ページを開く", () => {
    expect(parseHash("#/admin")).toEqual({ page: "admin" });
  });
});
