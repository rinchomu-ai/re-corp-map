import { describe, expect, it } from "vitest";
import { extractEntries, pickSections, splitSections } from "../scripts/lib/listSections";

const text = `概要の文
== 概要 ==
本文
== 保有物件 ==
=== オフィス ===
* [[新宿三井ビルディング]]（[[東京都]][[新宿区]]）
* [[港区 (東京都)|港区]]の [[NBF日比谷ビル|日比谷ビル]]
* 芝NBFタワー（2005年取得）
=== 売却済み ===
* [[売った物件ビル]]
== 脚注 ==
* [[載せないビル]]
`;

describe("会社記事の一覧の読み取り", () => {
  it("対象の節と下位の節を集め、売却済みの節は除く", () => {
    const picked = pickSections(splitSections(text), /保有|物件/, /売却|脚注/);
    expect(picked.map((p) => p.title)).toEqual(["保有物件"]);
    expect(picked[0].text).toContain("新宿三井ビルディング");
    expect(picked[0].text).not.toContain("売った物件ビル");
    expect(picked[0].text).not.toContain("載せないビル");
  });

  it("箇条書きの先頭の建物リンクを取り、地名リンクは飛ばす。リンクのない建物名も取る", () => {
    const [p] = pickSections(splitSections(text), /保有/, /売却|脚注/);
    expect(extractEntries(p.text)).toEqual([
      { link: "新宿三井ビルディング", name: "新宿三井ビルディング" },
      { link: "NBF日比谷ビル", name: "日比谷ビル" },
      { link: null, name: "芝NBFタワー" },
    ]);
  });

  it("表の行からも取り出し、会社名・所在地のセルは建物にしない", () => {
    const table = `{| class="wikitable"
! 物件名 !! 所在地 !! 前所有者
|-
| [[汐留ビルディング]] || [[港区 (東京都)|港区]] || [[三井不動産]]
|-
| style="x" | [[北の丸スクエア]]
|}`;
    expect(extractEntries(table).map((e) => e.link)).toEqual(["汐留ビルディング", "北の丸スクエア"]);
  });
});
