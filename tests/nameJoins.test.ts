import { describe, expect, it } from "vitest";
import joins from "../data/curated/company-name-joins.json";
import { indexJoins, joinSplitNames } from "../src/domain/nameJoins";

const row = (role: string, company: string, url = "u") => ({ key: `${role}|${company}`, role, company, company_wikidata: "", flags: [] as string[], reference_urls: [url] });
const index = indexJoins(joins.joins);
const names = (items: ReturnType<typeof row>[]) => joinSplitNames(items, index).items.map((i) => `${i.role}:${i.company}`);

describe("「・」で切れた会社名をつなぎ直す", () => {
  it("同じ役割で並んでいればつなぐ", () => {
    expect(names([row("developer", "三井不動産"), row("developer", "ディー"), row("developer", "エヌ"), row("developer", "エー"), row("developer", "東急")])).toEqual(["developer:三井不動産", "developer:ディー・エヌ・エー", "developer:東急"]);
  });
  it("役割や出典が違えばつながない", () => {
    expect(names([row("developer", "住宅"), row("designer", "都市整備公団")])).toHaveLength(2);
    expect(names([row("developer", "住宅"), row("developer", "都市整備公団", "v")])).toHaveLength(2);
  });
  it("正しい名前が別の行にあれば重ねない", () => {
    expect(names([row("operator", "そごう・西武"), row("operator", "そごう"), row("operator", "西武")])).toEqual(["operator:そごう・西武"]);
  });
});
