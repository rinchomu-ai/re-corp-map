import { describe, expect, it } from "vitest";
import { abbrOf, buildNoteIndex, formatNote, normalizeCompany, withNote } from "../src/domain/companyNotes";

const curated = {
  companies: {
    "SCJ One (S) Pte. Ltd.": { country: "シンガポール", group: "SC Capital Partners系", sources: ["https://a"] },
    大京: { aliases: ["株式会社大京"], group: "オリックス系", sources: ["https://b"] },
    KJRMホールディングス: { aliases: ["株式会社ＫＪＲＭホールディングス"], country: "米国", group: "KKR系", sources: ["https://c"] },
  },
};
const sponsors = {
  reits: {
    日本ビルファンド投資法人: { asset_manager: "日本ビルファンドマネジメント株式会社", shareholders: [{ name: "三井不動産株式会社", pct: 46 }, { name: "住友生命", pct: 35 }], source_url: "https://s1", checked_at: "x" },
    野村不動産マスターファンド投資法人: { asset_manager: "野村不動産投資顧問株式会社", shareholders: [{ name: "野村不動産ホールディングス株式会社", pct: 100 }], source_url: "https://s2", checked_at: "x" },
    日本都市ファンド投資法人: { asset_manager: "株式会社ＫＪＲマネジメント", shareholders: [{ name: "株式会社ＫＪＲＭホールディングス", pct: 100 }], source_url: "https://s3", checked_at: "x" },
    分散投資法人: { asset_manager: "分散運用", shareholders: [{ name: "A社", pct: 20 }, { name: "B社", pct: 20 }], source_url: "https://s4", checked_at: "x" },
  },
};
const idx = buildNoteIndex(curated, sponsors);

describe("会社名の補足（国名・系列）", () => {
  it("海外企業は国名とグループ", () => {
    expect(withNote(idx, "SCJ One (S) Pte. Ltd.")).toBe("SCJ One (S) Pte. Ltd.（シンガポール・SC Capital Partners系）");
  });
  it("社名から分からない系列会社はグループ名。法人格の有無は問わない", () => {
    expect(withNote(idx, "大京")).toBe("大京（オリックス系）");
    expect(withNote(idx, "株式会社大京")).toBe("株式会社大京（オリックス系）");
  });
  it("REIT と運用会社は、運用会社の最大株主から系列を付ける", () => {
    expect(withNote(idx, "日本ビルファンド投資法人")).toBe("日本ビルファンド投資法人（NBF・三井不動産系）");
    expect(withNote(idx, "日本ビルファンドマネジメント株式会社")).toBe("日本ビルファンドマネジメント株式会社（三井不動産系）");
  });
  it("最大株主が海外の持株会社なら、その先（国名・グループ）を使う", () => {
    expect(withNote(idx, "日本都市ファンド投資法人")).toBe("日本都市ファンド投資法人（JMF・米国・KKR系）");
  });
  it("社名にグループ名がもう入っていれば付けない／最大株主が3分の1未満なら付けない", () => {
    expect(withNote(idx, "野村不動産マスターファンド投資法人")).toBe("野村不動産マスターファンド投資法人（NMF）");
    expect(withNote(idx, "分散投資法人")).toBe("分散投資法人");
    expect(withNote(idx, "三井不動産")).toBe("三井不動産");
    expect(formatNote({ group: "大和ハウス工業系", sources: [] }, "大和ハウスリート投資法人")).toBe("");
    expect(formatNote({ group: "阪急阪神不動産系", sources: [] }, "阪急阪神リート投資法人")).toBe("");
  });
  it("正規化は全角・法人格・空白の違いを吸収する", () => {
    expect(normalizeCompany("株式会社ＫＪＲＭホールディングス")).toBe(normalizeCompany("KJRMホールディングス"));
    expect(formatNote(undefined)).toBe("");
  });
  it("略称は社名の後ろに付け、社名に入っているものは重ねない", () => {
    expect(abbrOf("ジャパンリアルエステイト投資法人")).toBe("JRE");
    expect(abbrOf("KDX不動産投資法人")).toBeNull();
    expect(withNote(new Map(), "東京地下鉄")).toBe("東京地下鉄（東京メトロ）");
  });
});
