import { describe, expect, it } from "vitest";
import { brandOf } from "../scripts/lib/brands";

const co = (n: string) => brandOf(n)?.company ?? null;

describe("建物名のブランドからの推定", () => {
  it("先頭のブランドで会社を推定する", () => {
    expect(co("ラ・トゥール新宿")).toBe("住友不動産");
    expect(brandOf("ラ・トゥール代官山", 139.70, 35.65)?.company).toBe("住友不動産");
    expect(brandOf("ラ・トゥール広瀬川1", 140.87, 38.25)).toBeNull(); // 地方の同名物件
    expect(co("ラトゥール綾小路")).toBeNull(); // 中黒なしは別会社が多い
    expect(co("パークコート赤坂檜町ザ タワー")).toBe("三井不動産レジデンシャル");
    expect(co("ザ・パークハウス 西新宿タワー60")).toBe("三菱地所レジデンス");
    expect(co("Brillia Tower 池袋")).toBe("東京建物");
    expect(co("シティタワー品川")).toBe("住友不動産");
    expect(co("ライオンズマンション浜田山第三")).toBe("大京");
    expect(co("クリオ浦和仲町")).toBe("明和地所");
    expect(co("ガーラ・シティ渋谷幡ヶ谷")).toBe("FJネクスト");
  });
  it("途中に含むだけ・紛らわしい名前は推定しない", () => {
    expect(co("新宿パークタワー")).toBeNull();
    expect(co("ガーランド")).toBeNull();
    expect(co("ガーラ便利屋")).toBeNull();
    expect(co("クリオビル")).toBeNull();
    expect(co("三井住友銀行本店ビルディング")).toBeNull();
    expect(co("パークタワーホテル")).toBeNull();
  });
  it("分譲マンションは開発会社として扱う", () => {
    expect(brandOf("プラウドタワー東雲")?.role).toBe("developer");
    expect(brandOf("ラ・トゥール新宿")?.role).toBe("operator");
    expect(brandOf("住友不動産新宿グランドタワー")?.role).toBe("owner");
  });
});

describe("公式一覧が読めない大手の補い", () => {
  it("森ビル・三井不動産・東急不動産の名前で確実なもの", () => {
    expect(brandOf("六本木ヒルズ森タワー", 139.729, 35.660)?.company).toBe("森ビル");
    expect(brandOf("虎ノ門35森ビル", 139.745, 35.666)?.company).toBe("森ビル");
    expect(brandOf("小森ビル", 139.77, 35.68)).toBeNull();
    expect(brandOf("東京ミッドタウン日比谷")?.company).toBe("三井不動産");
    expect(brandOf("渋谷ソラスタ")?.company).toBe("東急不動産");
  });
});

describe("森ビル・森トラストの表記ゆれ", () => {
  it("MORIタワー・ARK HILLS・○○トラストタワー", () => {
    expect(brandOf("愛宕MORIタワー", 139.749, 35.663)?.company).toBe("森ビル");
    expect(brandOf("ARK HILLS FRONT TOWER", 139.741, 35.667)?.company).toBe("森ビル");
    expect(brandOf("城山トラストタワー", 139.744, 35.665)?.company).toBe("森トラスト");
  });
});
