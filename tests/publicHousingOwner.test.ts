import { describe, expect, it } from "vitest";
import { muniByKind, muniFromName } from "../scripts/focus/public-housing-owner";
import { MAJOR_COMPANIES } from "../src/domain/companyColors";

const gov = MAJOR_COMPANIES.find((c) => c.key === "gov")!;

describe("〇営の建物の自治体", () => {
  it("名前に自治体が入っていればそれ", () => {
    expect(muniFromName("北九州市営天神島駐車場")).toEqual({ muni: "北九州市", kind: "市" });
    expect(muniFromName("沖縄県営奥武山公園")?.muni).toBe("沖縄県");
    expect(muniFromName("都営南青山一丁目アパート")?.muni).toBe("東京都");
  });
  it("自治体名がなければ座標が要る", () => {
    expect(muniFromName("市営桜町駐車場")?.muni).toBeNull();
    expect(muniFromName("安謝第一市営住宅")?.muni).toBeNull();
  });
  it("営業所・市道・発電所は対象外", () => {
    expect(muniFromName("鍋林株式会社甲府営業所")).toBeNull();
    expect(muniFromName("小樽市道営住宅新築工事")).toBeNull();
    expect(muniFromName("県営 高田発電所")).toBeNull();
  });
  it("逆ジオコーダの結果から種別に合う自治体を選ぶ", () => {
    expect(muniByKind("長崎県長崎市桜町", "市")).toBe("長崎市");
    expect(muniByKind("沖縄県那覇市", "県")).toBe("沖縄県");
    expect(muniByKind("大阪府大阪市北区", "区")).toBe("北区");
  });
  it("できた名前は自治体の色（gov）に当たる", () => {
    for (const n of ["那覇市", "沖縄県", "東京都", "大阪府", "新温泉町"]) expect(gov.match.test(n)).toBe(true);
  });
});
