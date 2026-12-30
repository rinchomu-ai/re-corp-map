import { describe, expect, it } from "vitest";
import { goodName, solid } from "../scripts/seo/pick";
import { onRequestGet as bPage } from "../functions/b/[[path]]";
import { buildingPage, cidOf, leadOf, seoBucket, slugOf, type SeoBuilding } from "../src/seo/pages";

const b: SeoBuilding = { n: "テスト<ビル>", at: [139.7, 35.6], m: "13103", a: "東京都港区芝公園一丁目", h: 99.6, f: 25, y: 2010, c: [["general_contractor", "鹿島建設", "kajima.co.jp"], ["developer", "森ビル", "mori.co.jp"]], near: [["way/2", "隣のビル"]], same: [["relation/3", "別のビル"]] };

describe("検索用の建物ページ", () => {
  it("URL と建物IDを行き来できる。形の違うものは受け付けない", () => {
    expect(cidOf(slugOf("way/123"))).toBe("way/123");
    expect(cidOf("../data")).toBeNull();
    expect(cidOf("way-1x")).toBeNull();
  });
  it("紹介文は、分かっている会社だけを書く", () => {
    expect(leadOf(b)).toBe("テスト<ビル>は、東京都港区芝公園一丁目にある建物です（2010年竣工・地上25階・高さ約100m）。施工会社は鹿島建設、開発・建築主は森ビルです。");
  });
  it("題名・正規のURL・地図へのリンクが入り、名前の記号は無害にする", () => {
    const h = buildingPage("way/1", b);
    expect(h).toContain("<title>テスト&lt;ビル&gt;の施工会社・開発会社はどこ？｜不動産マップ</title>");
    expect(h).toContain('rel="canonical" href="https://fudousanmap.pages.dev/b/way-1"');
    expect(h).toContain('href="/#/sel/way/1/139.700000,35.600000"');
    expect(h).toContain("人の確認前のものを含みます");
    expect(h).not.toContain("<ビル>");
  });
  it("推定・位置の未確認・終わった関係は載せない", () => {
    const i = { role: "general_contractor", company: "A", source: "research", reference_urls: ["https://a.jp"], flags: ["個別調査（2026-11-25、公開資料から。人の確認前）：Aビル"] };
    expect(solid(i)).toBe(true);
    expect(solid({ ...i, reference_urls: [] })).toBe(false);
    expect(solid({ ...i, valid_to: "2020" })).toBe(false);
    expect(solid({ ...i, flags: ["未確認・所在地の近くの建物（名前は不一致）"] })).toBe(false);
    expect(solid({ ...i, source: "houjin" })).toBe(false);
  });
  it("仮の名前・ありふれた名前は載せない", () => {
    expect(goodName("虎ノ門ヒルズ森タワー")).toBe(true);
    for (const n of ["（仮称）芝計画", "西友など4件が入る建物", "第一ビル", "山田邸", "ユニクロ", "タワーイースト", "(名前なし・神田錦町2-2)", "タリーズコーヒーが入る建物"]) expect(goodName(n), n).toBe(false);
  });
  it("データにない建物は 404（検索に載せない）", async () => {
    const env = { ASSETS: { fetch: async () => new Response(JSON.stringify(seoBucket("way/1") >= 0 ? { "way/1": b } : {})) } };
    expect((await bPage({ request: new Request("https://x/b/way-1"), env } as never)).status).toBe(200);
    const none = await bPage({ request: new Request("https://x/b/way-999"), env } as never);
    expect(none.status).toBe(404);
    expect(await none.text()).toContain("noindex");
  });
});
