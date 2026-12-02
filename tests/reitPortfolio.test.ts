import { describe, expect, it } from "vitest";
import { areaOf, kindOf, portfolioOf, summarize } from "../src/domain/reitPortfolio";

describe("REITが所有している建物の傾向（2026-12-02）", () => {
  it("位置で地域、建物名で種類を分ける", () => {
    expect(areaOf(139.76, 35.68)).toBe("都心（千代田・中央・港）");
    expect(areaOf(139.65, 35.7)).toBe("東京23区");
    expect(areaOf(135.5, 34.69)).toBe("関西");
    expect(areaOf(133.9, 34.66)).toBe("そのほかの地方");
    expect(kindOf("MFLP船橋")).toBe("物流");
    expect(kindOf("パークアクシス青山")).toBe("住宅");
    expect(kindOf("大手町ファーストスクエア")).toBe("オフィス");
  });
  it("多い順に並べ、割合つきの文にする", () => {
    const p = portfolioOf([
      { name: "Aビル", lng: 139.76, lat: 35.68 },
      { name: "Bビル", lng: 139.77, lat: 35.67 },
      { name: "C物流センター", lng: 135.5, lat: 34.69 },
    ]);
    expect(p.count).toBe(3);
    expect(summarize(p.areas, p.count)).toBe("都心（千代田・中央・港） 2棟（67%）・関西 1棟（33%）");
    expect(p.kinds[0]).toEqual(["オフィス", 2]);
  });
});
