import { describe, expect, it } from "vitest";
import FILE from "../data/curated/brands.json";
import { BRANDS, brandOfName } from "../src/domain/brands";
import { brandOf } from "../scripts/lib/brands";
// @ts-expect-error .mjs（型なし）
import { inferBrandCompany } from "../scripts/focus/name-brand-hints.mjs";

describe("ブランド → 会社の表（data/curated/brands.json）", () => {
  it("どの行も正規表現として読め、id が重ならない", () => {
    const ids = new Set<string>();
    for (const b of FILE.brands) {
      expect(() => new RegExp(b.pattern, b.flags ?? "")).not.toThrow();
      expect(ids.has(b.id)).toBe(false);
      ids.add(b.id);
      expect(b.company).toBeTruthy();
    }
  });
  it("3か所（画面の一覧・スクリプト・名前からの推定）が同じ表で同じ会社を返す", () => {
    const name = "ザ・パークハウス三軒茶屋タワー";
    expect(brandOfName("mansion", name)?.company).toBe("三菱地所レジデンス");
    expect(brandOf(name)?.company).toBe("三菱地所レジデンス");
    expect(inferBrandCompany(name).company).toBe("三菱地所レジデンス");
    expect(brandOfName("mansion", "プレサンス難波駅前")?.company).toBe("プレサンスコーポレーション");
    expect(brandOfName("office", "住友生命仙台中央ビル")?.company).toBe("住友生命");
  });
  it("ブランドが名前の途中にあるだけの建物には付けない", () => {
    expect(brandOfName("mansion", "新宿パークタワー")).toBeNull();
    expect(inferBrandCompany("新宿パークタワー").company).toBe("");
    // 「ルネ」（総合地所）は「ルネサンス」に当てない。ルネサンスは 2026-12-10 から新日本建物のブランドとして別にある
    expect(brandOfName("mansion", "ルネサンス東京")?.id).toBe("c-ルネサンス");
    expect(brandOfName("mansion", "ルネサンス東京")?.company).not.toBe("総合地所");
    expect(brandOfName("mansion", "ルネ東京")?.company).toBe("総合地所");
    // 見間違えにくいブランド（inside）は、地名が先に来る名前でも当てる
    expect(brandOfName("mansion", "岡本パークホームズ")?.company).toBe("三井不動産レジデンシャル");
    expect(inferBrandCompany("豊中立花町シティハウス").company).toBe("住友不動産");
  });
  it("範囲の決まりがあるブランドは範囲の外では付けない", () => {
    expect(brandOfName("mansion", "ラ・トゥール新宿", 139.7, 35.69)?.company).toBe("住友不動産");
    expect(brandOfName("mansion", "ラ・トゥール博多", 130.4, 33.59)).toBeNull();
    expect(inferBrandCompany("ラ・トゥール博多", 130.4, 33.59).company).toBe("");
  });
  it("一覧タブにはマンションとオフィスだけ", () => {
    expect(BRANDS.every((b) => b.kind === "mansion" || b.kind === "office")).toBe(true);
    expect(BRANDS.length).toBeGreaterThan(70);
  });
});
