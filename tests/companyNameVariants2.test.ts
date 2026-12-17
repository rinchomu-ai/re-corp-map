import { describe, expect, it } from "vitest";
import { canonicalCompany } from "../src/domain/companyName";
import { isSuspectName } from "../src/domain/companyClean";

// 2026-12-17 表記ゆれの洗い出し（docs/会社名の表記ゆれの洗い出し.md）
describe("同じ法人と確かめた表記ゆれは1社にまとまる", () => {
  it.each([
    ["松田平田設計事務所", "松田平田設計"],
    ["松田平田設計・当社", "松田平田設計"],
    ["松田平田建築事務所", "松田平田設計"],
    ["高松建設", "髙松建設"],
    ["浅沼組", "淺沼組"],
    ["藤沢建設", "藤澤建設"],
    ["富士工", "冨士工"],
    ["新日鉄", "新日本製鐵"],
    ["長谷工コーポレーシヨン", "長谷工コーポレーション"],
    ["鹿島建設建設", "鹿島建設"],
    ["福田組本社一級建築士事務所", "福田組"],
    ["久米建築事務所", "久米設計"],
    ["坂倉準三建築設計事務所", "坂倉準三建築研究所"],
    ["槙総合計画研究所", "槇総合計画事務所"],
    ["フジタ工業", "フジタ"],
    ["NIPPOコーポレーション", "NIPPO"],
    ["日榮不動産", "日栄不動産"],
    ["設計:松田平田設計", "松田平田設計"],
    ["実施設計：久米設計", "久米設計"],
    ["発注者:都市基盤整備公団", "都市基盤整備公団"],
  ])("%s → %s", (a, b) => {
    expect(canonicalCompany(a)).toBe(canonicalCompany(b));
  });
});

describe("名前が似ていても別の会社はまとめない", () => {
  it.each([
    ["栗本建設", "栗本建設工業"],
    ["日新建設", "日新建設工業"],
    ["佐伯建設", "佐伯建設工業"],
    ["富士建設", "富士建設工業"],
    ["鹿嶋市", "鹿島市"],
    ["東京会館", "東京會舘"],
    ["横河設計工房", "横河建築設計事務所"],
    ["高嶋屋", "髙島屋"],
    ["三井不動産建設", "三井不動産"],
    ["大成", "大成建設"],
    ["清水", "清水建設"],
  ])("%s と %s は別", (a, b) => {
    expect(canonicalCompany(a)).not.toBe(canonicalCompany(b));
  });
});

describe("2社以上を区切りで並べた名前は候補に出さない", () => {
  it.each(["大京・相鉄不動産", "三菱地所・丸紅", "トヨタホーム、大京", "日本管財住宅管理・プレサンスコミュニティ", "高知県・高知市"])("%s", (n) => {
    expect(isSuspectName(n)).toBe(true);
  });
  it.each(["三菱地所・サイモン", "安藤・間", "そごう・西武", "村野・森建築事務所", "住宅・都市整備公団", "鉄道建設・運輸施設整備支援機構", "公益財団法人鳥取市公園・スポーツ施設協会"])("%s は1社の名前", (n) => {
    expect(isSuspectName(n)).toBe(false);
  });
});

describe("検索は旧字・新字を同じに扱う", () => {
  it("浅沼組で淺沼組、高松建設で髙松建設が見つかる", async () => {
    const { normalizeText } = await import("../src/domain/search");
    expect(normalizeText("淺沼組").includes(normalizeText("浅沼組"))).toBe(true);
    expect(normalizeText("髙松建設").includes(normalizeText("高松建設"))).toBe(true);
    expect(normalizeText("藤澤建設").includes(normalizeText("藤沢"))).toBe(true);
  });
});
