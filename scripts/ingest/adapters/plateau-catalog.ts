/**
 * PLATEAU（国土交通省 3D都市モデル）データカタログ・アダプター【仮実装：カタログ探索のみ】
 *
 * 現状: 公式データカタログ GraphQL から対象区の建築物モデル（bldg）配信URL・年度・LODを取得し記録する。
 * 未実装: 3D Tiles / CityGML から建物フットプリント・高さ・gml:id を取り出して BuildingCandidate に正規化する処理。
 *         （CityGML は区単位で数百MB級のため、全国展開時はタイル単位の分割取得とストリーム処理が必要）
 *
 * ライセンス: 公共データ利用規約第1.0版（PDL1.0, CC BY 4.0 互換）。出典表記・加工の旨の明記が必要。
 *             著作権は各自治体に帰属する場合がある。測量法等の個別制約の有無をデータセットごとに確認する。
 */
import type { IngestContext, IngestResult, SourceAdapter } from "./types";

const ENDPOINT = "https://api.plateauview.mlit.go.jp/datacatalog/graphql";
// 初期エリアにかかる区: 渋谷区(13113)、表参道の一部が港区(13103)
export const INITIAL_AREA_CODES = ["13113", "13103"];

export const plateauCatalogAdapter: SourceAdapter = {
  id: "plateau-catalog",
  licenseKey: "plateau",
  async fetch(ctx: IngestContext): Promise<IngestResult> {
    const query = `{ datasets(input:{areaCodes:${JSON.stringify(INITIAL_AREA_CODES)}, includeTypes:["bldg"]}) { id name year ... on PlateauDataset { items { id format lod url } } } }`;
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": ctx.userAgent },
      body: JSON.stringify({ query }),
    });
    if (!res.ok) throw new Error(`PLATEAU catalog HTTP ${res.status}`);
    const json = (await res.json()) as { data?: { datasets: unknown[] }; errors?: unknown };
    if (json.errors) throw new Error(`PLATEAU catalog error: ${JSON.stringify(json.errors).slice(0, 300)}`);
    const datasets = json.data?.datasets ?? [];
    ctx.log(`PLATEAU bldg datasets: ${datasets.length}`);
    const years = (datasets as { year?: number }[]).map((d) => d.year).filter(Boolean);
    return {
      source_dataset: "plateau",
      source_version_or_date: years.length ? `catalog-years:${[...new Set(years)].join(",")}` : ctx.now,
      candidates: [], // 地物の取り込みは未実装（上記コメント参照）
      errors: [],
      meta: { datasets },
    };
  },
};
