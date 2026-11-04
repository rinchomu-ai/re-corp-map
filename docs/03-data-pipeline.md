# Phase 4：建物候補の取り込み設計と小規模実データ検証

## レイヤー構成

```
[建物候補レイヤー]  自動取得・全国展開を想定          data/ingest/<source>/candidates.json
   OSM / PLATEAU / 行政データ … ソース別アダプター → 正規化 → 重複候補検出 → 差分
        │ candidate_refs（ソース名＋ソースID）で対応付け（自動統合しない）
        ▼
[建物レコード]      人が同定した棟（Building）         data/curated/buildings.json
        │
[企業関係レイヤー]  出典確認済みのみ公開               data/curated/{companies,relationships,evidence}.json
   AI抽出は verification_status=under_review, extraction_method=ai_candidate で登録 → 人のレビュー → verified
        │
        ▼  scripts/publish.ts（公開ゲート）
[公開データ]        public/data/candidates.geojson, public/data/{real,demo}/bundle.json
```

## ソース調査（2026-11-04 時点、一次確認）

| ソース | ライセンス | 商用 | 再配布 | 帰属表示 | 更新 | API制限 | 初期エリアのカバレッジ | 採否 |
|---|---|---|---|---|---|---|---|---|
| OpenStreetMap（Overpass） | ODbL 1.0 | 可 | 可（派生DB公開時はODbLで提供が必要になり得る） | © OpenStreetMap contributors | 随時 | 公開Overpassは1日1万リクエスト・1GB未満が目安、識別可能なUA | 建物形状7,494件。名称1,038件(14%)、高さ1,386件(18%)、階数1,802件(24%)、住所271件(4%) | **採用（取込済み）** |
| PLATEAU 建築物モデル | 公共データ利用規約1.0（CC BY 4.0互換） | 可 | 可 | 「国土交通省 PLATEAU を加工して作成」等 | 年度 | カタログGraphQL。配布は区単位で大容量 | 渋谷区(13113)・港区(13103)とも2025年度版あり。渋谷区 LOD1/LOD2、港区 LOD1/LOD2/LOD3（3D Tiles）をカタログで確認 | **カタログ取得のみ**。地物の取込は未実装 |
| 不動産情報ライブラリ等の行政API | 各利用規約 | — | — | — | — | — | 個別建物の所有・運営企業は提供しない前提（仕様§5.1） | 未調査 |
| 登記情報 | 有料・利用条件あり | — | 再配布不可の可能性 | — | — | — | — | 未採用（費用・再利用条件の確認が必要） |

ライセンス台帳：`data/sources/sources.json`。`approval` が `approved` で始まらないソースは取込スクリプトが実行を拒否する。

## インポート処理（`npm run ingest:osm`）

1. **取得**：ソース別アダプター（`scripts/ingest/adapters/*.ts`、共通IF `SourceAdapter`）。429/5xx は待機して最大3回再試行
2. **正規化**：`BuildingCandidate` へ。ソース名・ソースID・取得日時・データ版（Overpassの `timestamp_osm_base`）・ライセンス参照・形状精度・同定確度を保存。断片的な住所や不正な高さ値は採用しない
3. **重複候補検出**：同位置の二重登録（代表点の包含＋面積比）、近接同名（120m以内）を `duplicate_cluster_id` でまとめ `needs_review` に。**自動統合はしない**
4. **差分更新**：前回スナップショットとの added / removed / changed を `diff-*.json` に出力し、前回分を `previous.json` に退避
5. **実行記録**：`data/ingest/runs.json` に開始・終了・件数・エラー（地物単位の変換失敗を含む）を追記

### 実取得の結果（2026-11-04 09:37 UTC 版）

- 範囲：初期エリアの矩形のみ（約2.1km × 2.0km）。**全国データは取得していない**
- 7,494件（way 7,486 / multipolygon relation 8）、変換エラー0件、重複候補21件
- 精度：OSMは有志のトレースで精度保証なし。1地物が1棟に対応するとは限らない（同定確度は名称ありで medium、なしで low）

## 全国展開に向けた設計（未実装）

- 公開Overpassで全国は取得しない。Geofabrik の日本地域抽出PBF（日次更新）を osmium 等でフィルタし、同じ `BuildingCandidate` に正規化する `osm-pbf` アダプターを追加する
- PLATEAU は CityGML／3D Tiles からフットプリント・高さ・`gml:id` を取り出す `plateau-bldg` アダプターを追加。OSM候補とは空間突合して対応候補を作るが、統合は人が確認する
- 配信はGeoJSON一括ではなく、ベクトルタイル（PMTiles 等）を生成して地図に載せる
- DBは PostGIS（空間インデックス・全文検索）へ移行し、候補・レコード・関係・出典・変更履歴をテーブル化する
- 網羅率・形状精度・更新日・ソース別件数を地域ごとに集計して監視する

## AIによる企業関係抽出（設計のみ、未実装）

- 出力は必ず `Relationship`（`verification_status: "under_review"`, `extraction_method: "ai_candidate"`）と `Evidence`（URL・根拠箇所 `locator`・要約・取得日）
- 役割・対象スコープ（建物/土地/施設/SPC/ファンド等）・対象時点を候補として付与。確定は人が行う
- 公開ゲートは `reviewed_by` / `reviewed_at` がなく `verified` でない関係を常に差し止める（テスト済み）
