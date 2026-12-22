import { describe, expect, it } from "vitest";
import { buildingCompanyColor, buildingGcColor, MAJOR_COMPANIES, MAJOR_GCS, majorOf, OTHER_COMPANY_COLOR, setParentCompanies } from "../src/domain/companyColors";
import type { HintBuilding, HintItem } from "../src/domain/hints";

const item = (role: string, company: string): HintItem => ({
  key: `${role}|${company}`,
  role,
  role_label: role,
  company,
  company_wikidata: "x",
  valid_from: null,
  valid_to: null,
  reference_urls: [],
  flags: [],
});
const b = (...items: HintItem[]): HintBuilding => ({ building_label: "b", wikidata_item: "", lng: 0, lat: 0, items });
const color = (key: string) => MAJOR_COMPANIES.find((m) => m.key === key)!.color;

describe("建物を会社の色で塗る", () => {
  it("大手5社とグループ会社は会社の色", () => {
    expect(majorOf("三菱地所レジデンス")?.key).toBe("mec");
    expect(majorOf("株式会社三井不動産")?.key).toBe("mitsui");
    expect(majorOf("野村不動産マスターファンド投資法人")?.key).toBe("nomura");
    expect(majorOf("三井住友銀行")).toBeNull();
    expect(buildingCompanyColor(b(item("owner", "三菱地所")))?.color).toBe(color("mec"));
  });
  it("所有 → 開発 → 運営の順で決める（施工会社では塗らない）", () => {
    expect(buildingCompanyColor(b(item("operator", "三井不動産"), item("owner", "住友不動産")))?.color).toBe(color("sumitomo"));
    expect(buildingCompanyColor(b(item("general_contractor", "大成建設")))).toBeNull();
  });
  it("色を決めた会社以外の会社はピンク、情報がなければ塗らない", () => {
    expect(buildingCompanyColor(b(item("owner", "NTT都市開発")))?.color).toBe(OTHER_COMPANY_COLOR);
    expect(buildingCompanyColor(b())).toBeNull();
  });
  it("東急不動産（グループ含む）と東急（鉄道系）は分ける", () => {
    expect(majorOf("東急不動産")?.key).toBe("tokyu");
    expect(majorOf("東急リゾーツ&ステイ")?.key).toBe("tokyu");
    expect(majorOf("東急住宅リース")?.key).toBe("tokyu");
    expect(majorOf("東急")?.key).toBe("tokyu-rail");
    expect(majorOf("東急電鉄")?.key).toBe("tokyu-rail");
    expect(majorOf("東京急行電鉄")?.key).toBe("tokyu-rail");
    expect(majorOf("株式会社東急文化村")?.key).toBe("tokyu-rail");
    expect(majorOf("東急リアル・エステート投資法人")?.key).toBe("tokyu-rail");
    expect(majorOf("東急・東日本旅客鉄道・東京地下鉄")?.key).toBe("tokyu-rail");
    expect(majorOf("東急建設")).toBeNull();
  });
  it("各社の色はそれぞれ違い、その他の会社の色とも違う", () => {
    const cs = MAJOR_COMPANIES.map((m) => m.color);
    expect(new Set([...cs, OTHER_COMPANY_COLOR]).size).toBe(MAJOR_COMPANIES.length + 1);
    expect(majorOf("森トラストリート投資法人")?.key).toBe("moritrust");
    expect(majorOf("東京建物")?.key).toBe("tatemono");
    expect(majorOf("ヒューリック")?.key).toBe("hulic");
  });
  it("JRグループは各社・グループ会社をまとめて1色", () => {
    for (const c of ["東日本旅客鉄道", "九州旅客鉄道", "ＪＲ西日本プロパティーズ", "ジェイアール東日本ビルディング", "JR長崎シティ"])
      expect(majorOf(c)?.key).toBe("jr");
    expect(majorOf("鉄建建設")).toBeNull();
    expect(majorOf("東日本鉄道文化財団")).toBeNull();
  });
  it("ゼネコンタブでは施工会社の色。大手以外はピンク、施工の情報がなければ塗らない", () => {
    const gc = (key: string) => MAJOR_GCS.find((m) => m.key === key)!.color;
    expect(buildingGcColor(b(item("general_contractor", "株式会社大林組")))?.color).toBe(gc("obayashi"));
    expect(buildingGcColor(b(item("general_contractor", "木内建設"), item("general_contractor", "鹿島建設")))?.color).toBe(gc("kajima"));
    expect(buildingGcColor(b(item("general_contractor", "木内建設")))?.color).toBe(OTHER_COMPANY_COLOR);
    expect(buildingGcColor(b(item("owner", "三井不動産")))).toBeNull();
    expect(new Set([...MAJOR_GCS.map((m) => m.color), OTHER_COMPANY_COLOR]).size).toBe(MAJOR_GCS.length + 1);
  });
});

describe("公共のまとめ色（都道府県・市区町村・財団法人系）", () => {
  it("運営者が多い建物では、テナントの自治体・財団で色を決めない（会社の色は今まで通り）", () => {
    const ops = (...names: string[]) => names.map((n) => item("operator", n));
    // GINZA SIX のように、運営者がたくさんいて社団法人がテナントとして入っているだけ
    expect(buildingCompanyColor(b(...ops("一般社団法人観世会", "大丸松坂屋百貨店", "鴻池運輸", "三井住友銀行", "陽栄")))?.color).toBe(OTHER_COMPANY_COLOR);
    expect(buildingCompanyColor(b(...ops("品川区", "A社", "B社", "C社", "D社")))?.color).toBe(OTHER_COMPANY_COLOR);
    // 運営者が少なければ今まで通り（美術館の指定管理など）
    expect(buildingCompanyColor(b(...ops("公益財団法人石橋財団")))?.color).toBe(color("zaidan"));
    // 大手の会社は運営者が多くても色を付ける
    expect(buildingCompanyColor(b(...ops("三菱地所", "A社", "B社", "C社", "D社")))?.color).toBe(color("mec"));
  });
  it("名前が「区」「村」で終わるだけの団体は自治体にしない", () => {
    expect(majorOf("十三湖土地改良区")).toBeNull();
    expect(majorOf("社会福祉法人元気村")).toBeNull();
    expect(majorOf("イエズス会日本管区")).toBeNull();
    expect(majorOf("クーズ郡空港地区")).toBeNull();
    expect(majorOf("財団法人世田谷区都市整備公社")?.key).toBe("zaidan");
    expect(majorOf("千代田区")?.key).toBe("gov");
    expect(majorOf("会津若松市")?.key).toBe("gov");
  });
  it("国の機関・独立行政法人も自治体と同じ色（UR・住宅供給公社は除く）", () => {
    expect(majorOf("独立行政法人住宅金融支援機構")?.key).toBe("gov");
    expect(majorOf("国土交通省")?.key).toBe("gov");
    expect(majorOf("関東地方整備局")?.key).toBe("gov");
    expect(majorOf("国立大学法人東京大学")?.key).toBe("gov");
    expect(majorOf("独立行政法人都市再生機構")?.key).not.toBe("gov");
    expect(majorOf("東京都住宅供給公社")?.key).not.toBe("gov");
    expect(majorOf("省エネ株式会社")).toBeNull();
  });
  it("子会社は親会社（大手）の色にする。親の表にない会社は変わらない", () => {
    setParentCompanies({ 東京ドーム: "三井不動産" });
    expect(majorOf("東京ドーム")?.key).toBe("mitsui");
    expect(majorOf("株式会社東京ドーム")?.key).toBe("mitsui");
    expect(majorOf("どこかの会社")).toBeNull();
    setParentCompanies(null);
    expect(majorOf("東京ドーム")).toBeNull();
  });
  it("自治体と財団・社団法人を判定する", () => {
    expect(majorOf("東京都")?.key).toBe("gov");
    expect(majorOf("長崎県")?.key).toBe("gov");
    expect(majorOf("福岡市")?.key).toBe("gov");
    expect(majorOf("品川区")?.key).toBe("gov");
    expect(majorOf("一般財団法人福岡コンベンションセンター")?.key).toBe("zaidan");
    expect(majorOf("公益財団法人東京都歴史文化財団")?.key).toBe("zaidan");
    expect(majorOf("東京都住宅供給公社")).toBeNull();
    expect(majorOf("三菱地所株式会社")?.key).toBe("mec");
  });
});

describe("公共施設の設置者", () => {
  it("設置者（role=other）は所有者の次、運営より先に見る", () => {
    const est: HintItem = { ...item("other", "福岡市"), role_label: "設置者" };
    expect(buildingCompanyColor(b(item("operator", "一般財団法人福岡コンベンションセンター"), est))?.major?.key).toBe("gov");
    expect(buildingCompanyColor(b(item("owner", "三井不動産"), est))?.major?.key).toBe("mitsui");
    expect(buildingCompanyColor(b(item("other", "福岡市")))).toBeNull();
  });
});

describe("持ち主が民間の建物は、昔の建築主が国でも国の色にしない（JPタワー）", () => {
  it("持ち主が日本郵便・建築主が逓信省ならピンク", () => {
    const c = buildingCompanyColor(b(item("operator", "三菱地所"), item("owner", "日本郵便"), item("developer", "郵便局"), item("developer", "逓信省")));
    expect(c).toEqual({ color: OTHER_COMPANY_COLOR, company: "日本郵便", major: null });
  });
  it("持ち主が国、または持ち主が分からず建築主が省なら、これまでどおり国の色", () => {
    expect(buildingCompanyColor(b(item("operator", "防衛省"), item("owner", "国")))?.color).toBe(color("gov"));
    expect(buildingCompanyColor(b(item("developer", "逓信省")))?.color).toBe(color("gov"));
  });
});
