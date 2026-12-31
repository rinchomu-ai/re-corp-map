import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { usableExtras } from "../src/domain/plateau";

it("測れていない高さ（9999m）の形は描かない", () => {
  const f = (h: unknown) => ({ properties: { h } });
  expect(usableExtras([f(12.3), f(9999), f(0), f(null), f(634)]).map((x) => x.properties.h)).toEqual([12.3, 634]);
});
it("仮の値と分かった高さは、実測として出さない一覧に入っている", () => {
  const fix = new Set(JSON.parse(readFileSync("public/data/heights/fix.json", "utf8")).cids);
  const g = JSON.parse(readFileSync("data/curated/height-placeholders.json", "utf8")).groups as { cids: string[] }[];
  expect(g.flatMap((x) => x.cids).filter((c) => !fix.has(c))).toEqual([]);
});
