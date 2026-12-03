import { describe, expect, it } from "vitest";
import { brandOfName, brandRows, BRANDS } from "../src/domain/brands";
import { parseHash } from "../src/router";

describe("マンション・オフィスビルのブランドの一覧", () => {
  it("建物名の頭のブランドで会社が決まる（途中に入っているだけのものは取らない）", () => {
    expect(brandOfName("mansion", "プラウド南麻布")?.company).toBe("野村不動産");
    expect(brandOfName("mansion", "ザ・パークハウス 西新宿タワー60")?.company).toBe("三菱地所レジデンス");
    expect(brandOfName("mansion", "パークコート赤坂檜町ザ タワー")?.company).toBe("三井不動産レジデンシャル");
    expect(brandOfName("mansion", "ＢＲＩＬＬＩＡ ＴＯＷＥＲ")?.id).toBe("brillia");
    expect(brandOfName("mansion", "パークキューブ西ヶ原ステージ")?.id).toBe("parkcube");
    expect(brandOfName("mansion", "新宿パークタワー")).toBeNull();
    expect(brandOfName("mansion", "住友不動産新宿グランドタワー")).toBeNull(); // オフィスはマンションの一覧に入れない
    expect(brandOfName("office", "住友不動産新宿グランドタワー")?.company).toBe("住友不動産");
    expect(brandOfName("office", "日本橋三井タワー")?.id).toBe("mitsui-bldg");
    expect(brandOfName("office", "六本木ヒルズ森タワー", 139.729, 35.66)?.id).toBe("mori-hills");
  });

  it("範囲を決めたブランドは、範囲の外の同名の建物を取らない", () => {
    expect(brandOfName("mansion", "ラ・トゥール新宿", 139.69, 35.69)?.id).toBe("latour");
    expect(brandOfName("mansion", "ラ・トゥール大阪", 135.5, 34.69)).toBeNull();
  });

  it("地図の建物を数え、多い順に並べ、地域と例を添える。公式の情報も付ける", () => {
    const rows = brandRows(
      "mansion",
      [
        { name: "プラウド目黒", lng: 139.7, lat: 35.63 },
        { name: "プラウドタワー千代田富士見", lng: 139.745, lat: 35.7 },
        { name: "ザ・パークハウス 三田", lng: 139.74, lat: 35.65 },
        { name: "名もないビル", lng: 139.7, lat: 35.6 },
      ],
      { brands: { proud: { official_count: "累計 約8万戸", sources: ["https://example.com"] } } },
    );
    expect(rows[0].brand.id).toBe("proud");
    expect(rows[0].buildings).toBe(2);
    expect(rows[0].examples).toEqual(["プラウド目黒", "プラウドタワー千代田富士見"]);
    expect(rows[0].areas.length).toBeGreaterThan(0);
    expect(rows[0].profile?.official_count).toBe("累計 約8万戸");
    expect(rows[1].brand.id).toBe("parkhouse");
    expect(rows.length).toBe(BRANDS.filter((b) => b.kind === "mansion").length); // 地図に0棟のブランドも並べる
  });

  it("一覧のアドレス", () => {
    expect(parseHash("#/brands/office")).toEqual({ page: "brands", kind: "office" });
    expect(parseHash("#/brands/mansion")).toEqual({ page: "brands", kind: "mansion" });
    expect(parseHash("#/brands")).toEqual({ page: "brands", kind: "mansion" });
  });
});
