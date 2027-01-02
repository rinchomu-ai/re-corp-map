import { describe, expect, it } from "vitest";
import { buildKnown, cleanCompany, fixBrackets, isSuspectName, stripLabels } from "../src/domain/companyClean";

const known = buildKnown(["清水建設", "飛島建設", "日建設計", "鹿島建設", "三菱地所", "三菱地所設計", "東京ガス"]);
const solid = new Set(["三菱地所設計"]);
const c = (n: string) => cleanCompany(n, known, solid);

describe("企業名の掃除", () => {
  it("2社の連結は分ける", () => expect(c("清水建設飛島建設")).toEqual({ kind: "concat", names: ["清水建設", "飛島建設"] }));
  it("JV・設計共同体は構成会社に分ける", () => {
    expect(c("清水建設日建設計設計共同企業体").names).toEqual(["清水建設", "日建設計"]);
    expect(c("清水建設・鹿島建設設計共同体").names).toEqual(["清水建設", "鹿島建設"]);
  });
  it("など・ほか・括弧の欠けは外す", () => {
    expect(c("清水建設など").names).toEqual(["清水建設"]);
    expect(c("清水建設ほか").names).toEqual(["清水建設"]);
    expect(c("清水建設)").names).toEqual(["清水建設"]);
    expect(c("「ほくでんエコエナジー株式会社").names).toEqual(["ほくでんエコエナジー株式会社"]);
    expect(fixBrackets("安藤ハザマ)")).toBe("安藤ハザマ");
  });
  it("事業部・支店付きは親会社に寄せる", () => {
    expect(c("清水建設東京建築第三事業部")).toEqual({ kind: "dept", names: ["清水建設"] });
    expect(c("鹿島建設関西支店").names).toEqual(["鹿島建設"]);
  });
  it("清水建設設計は親会社に", () => expect(c("清水建設設計").names).toEqual(["清水建設"]));
  it("実在の別会社・件数の多い名前は触らない", () => {
    expect(c("三菱地所設計").kind).toBe("ok");
    expect(c("東京ガス").kind).toBe("ok");
  });
  it("記号・数字だけは外す。住所は外す", () => {
    expect(c("*").kind).toBe("junk");
    expect(c("株式会社").kind).toBe("junk");
    expect(c("〒669-5215 兵庫県朝来市和田山町玉置１０７０").kind).toBe("address");
  });
  it("怪しい名前の判定", () => {
    for (const n of ["清水建設設計共同体", "清水建設など", "清水建設)", "清水建設東京支店", "清水建設日建設計設計"]) expect(isSuspectName(n)).toBe(true);
    for (const n of ["清水建設", "三菱地所設計", "竹中工務店", "名駅2丁目開発特定目的会社"]) expect(isSuspectName(n)).toBe(false);
  });
});

describe("資料の見出しを外す", () => {
  it("見出しを外し、2つ続くものは分ける", () => {
    expect(stripLabels("発注者:MM42開発")).toEqual(["MM42開発"]);
    // 役職と個人名は載せない（2027-01-03）
    expect(stripLabels("甲山市長山田太郎")).toEqual(["甲山市"]);
    expect(stripLabels("国立大学法人甲乙大学長山田")).toEqual(["国立大学法人甲乙大学"]);
    expect(stripLabels("出雲市長浜地区自治協会")).toBeNull();
    expect(stripLabels("株式会社長谷川工務店")).toBeNull();
    expect(stripLabels("上田市長和町中学校組合")).toBeNull();
    expect(stripLabels("原発注者:小学館発注者:小学館不動産")).toEqual(["小学館", "小学館不動産"]);
    expect(stripLabels(":鹿島建設")).toEqual(["鹿島建設"]);
  });
  it("会社名がないものは空、直すところがなければ null", () => {
    for (const n of ["管理：", "http://www.wikidata.org/.well-known/genid/aa", "File:Flag of Maebashi", "10:00-19:00"]) expect(stripLabels(n)).toEqual([]);
    for (const n of ["鹿島建設", "弁天町駅前開発土地信託事業(代表受託者:大和銀行)"]) expect(stripLabels(n)).toBeNull();
  });
  it("となりの欄がくっついた社名と、支店・東京本店つきの社名を直す", () => {
    expect(stripLabels("竹中工務店九州支店稼働率100.0%")).toEqual(["竹中工務店九州支店"]);
    expect(stripLabels("野村不動産コマース敷金・保証金-")).toEqual(["野村不動産コマース"]);
    const known = buildKnown(["鴻池組", "フジタ", "橋本店"]);
    expect(cleanCompany("鴻池組大阪本店", known).names).toEqual(["鴻池組"]);
    expect(cleanCompany("フジタ広島支店", known).names).toEqual(["フジタ"]);
    expect(cleanCompany("橋本店", known).names).toEqual(["橋本店"]);
  });
});

describe("工事の名前（2027-01-03）", () => {
  it("建物・計画の工事名は会社ではない", () => {
    for (const n of ["帝国ホテル本館新築工事", "新宿パークタワー建設工事", "日本興亜損保日本橋ビル建設工事", "TAビル新築工事建設", "横浜新都市センタービル新築工事JV", "大成京橋3-1プロジェクト新築工事", "カムテックス事務所棟新築工事"]) expect(stripLabels(n)).toEqual([]);
  });
  it("会社名に付いた語は外し、共同企業体はそのまま", () => {
    expect(stripLabels("フジタ建設工事")).toEqual(["フジタ"]);
    expect(stripLabels("発注者=グローバル・リート・パートナーズC号")).toEqual(["グローバル・リート・パートナーズC号"]);
    expect(stripLabels("鉄建建設工事共同企業体")).toBeNull();
    expect(stripLabels("清水建設株式会社")).toBeNull();
  });
});
