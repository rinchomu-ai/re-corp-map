import { describe, expect, it } from "vitest";
import { companiesFromField, infoboxFields } from "../scripts/lib/infobox";

describe("ウィキペディアの建築物情報欄の読み取り", () => {
  const wt = `{{建築物
|ビルディング名称 = 渋谷ストリーム<br />SHIBUYA STREAM
|位置 = {{Coord|display=inline, title}}
|施工 = 渋谷駅南街区プロジェクト新築工事共同企業体（[[東急建設|東急]]・[[大林組|大林]]）{{r|新建築}}
|デベロッパー = 東急・鈴基恒産・山善商事ほか {{r|新建築}}
|所有者 =
|管理運営 = [[東急不動産]]<ref name="a">出典</ref>
}}
本文`;
  const f = infoboxFields(wt);
  it("欄を取り出す（入れ子のテンプレートを壊さない）", () => {
    expect(f.get("位置")).toContain("Coord");
    expect(f.has("所有者")).toBe(false); // 空欄は無視
  });
  it("JVの構成会社はリンク先の正式名で取り、JV名を残す", () => {
    const c = companiesFromField(f.get("施工")!);
    expect(c.map((x) => x.name)).toEqual(["東急建設", "大林組"]);
    expect(c[0].jv).toBe("渋谷駅南街区プロジェクト新築工事共同企業体");
  });
  it("リンクのない会社名も区切って取り、『ほか』を外す", () => {
    expect(companiesFromField(f.get("デベロッパー")!).map((x) => x.name)).toEqual(["東急", "鈴基恒産", "山善商事"]);
  });
  it("「・」の入った1社の名前は切らない", () => {
    expect(companiesFromField("[[カルチュア・コンビニエンス・クラブ]]（[[指定管理者]]）").map((x) => x.name)[0]).toBe("カルチュア・コンビニエンス・クラブ");
    expect(companiesFromField("公益財団法人いたみ文化・スポーツ財団").map((x) => x.name)).toEqual(["公益財団法人いたみ文化・スポーツ財団"]);
  });
  it("脚注を除く", () => {
    expect(companiesFromField(f.get("管理運営")!).map((x) => x.name)).toEqual(["東急不動産"]);
  });
});
