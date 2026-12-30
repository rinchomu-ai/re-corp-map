import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { applyRelationExclusions, type RelationExclusion } from "../src/domain/relationExclusions";

const list = (JSON.parse(readFileSync("data/curated/relation-exclusions.json", "utf8")) as { exclusions: RelationExclusion[] }).exclusions;
const item = (role: string, company: string, source: string, ...reference_urls: string[]) => ({ role, company, source, reference_urls });

test("一覧: 会社名か出典のどちらかと、理由がある", () => {
  for (const x of list) {
    expect(x.cid).toMatch(/^(?:(way|relation|node)\/\d+|pt:-?[\d.]+,-?[\d.]+)$/);
    expect(Boolean(x.company || x.url) && Boolean(x.reason)).toBe(true);
  }
});

test("誤った行だけを外し、同じ名前の正しい行・ほかの建物は残す", () => {
  const h = {
    "way/176303041": { items: [item("operator", "大阪城ホール", "wikidata"), item("operator", "大阪城ホール", "research", "https://www.osaka-johall.com/company/")] },
    "way/1": { items: [item("operator", "大阪城ホール", "wikidata")] },
  };
  expect(applyRelationExclusions(h, list)).toBe(1);
  expect(h["way/176303041"].items.map((i) => i.source)).toEqual(["research"]);
  expect(h["way/1"].items.length).toBe(1);
});

test("出典で外すのは、出典が全部それのときだけ", () => {
  const plan = "https://www10.kankyo.metro.tokyo.lg.jp/koukai/download/01520keikakusyo.pdf";
  const h = { "way/1328708301": { items: [item("operator", "森トラスト", "research", plan), item("operator", "森ビル", "brand", "https://www.openstreetmap.org/way/1328708301", plan)] } };
  expect(applyRelationExclusions(h, list)).toBe(1);
  expect(h["way/1328708301"].items.map((i) => i.company)).toEqual(["森ビル"]);
});
