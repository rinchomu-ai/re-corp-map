# 建物と企業マップ（MVP）

渋谷駅〜原宿駅・表参道の一部を3D地図で表示し、建物ごとに開発・所有・運営・管理・施工・投資などの関係企業を調べるWebアプリのMVPです。
基準文書は `real_estate_corporate_map_spec_v1.1.md` です。

> **注意：現時点では、実在の企業関係データは1件も公開していません。**
> 企業・関係を表示するのは「デモモード」だけで、その企業名・建物名・関係・出典はすべて架空です（建物の形状だけOSMから借用）。
> 実データモードでは、OSMから取得した建物候補を「企業関係未確認」として表示します。

## 起動

```bash
npm install
```

```bash
npm run dev
```

ブラウザで http://localhost:5173 を開きます。`?mode=demo` または `?mode=real` でモードを固定できます。

その他のコマンド:

| コマンド | 内容 |
|---|---|
| `npm test` | テスト（ロジック・公開ゲート・検索・取込・UI・公開データ整合性） |
| `npm run build` | 型チェック＋本番ビルド（`dist/`。静的ホスティングで配信可能） |
| `npm run ingest:osm` | OSM（Overpass）から初期エリアの建物候補を再取得・差分更新 |
| `npm run ingest:plateau-catalog` | PLATEAU のデータカタログから建築物モデルの配信情報を記録 |
| `npm run build:demo` | 架空のデモデータを再生成 |
| `npm run publish:data` | 公開ゲートを通して `public/data/` を再生成 |
| `npm run data:all` | `build:demo` → `publish:data` |

## 環境変数

`.env.example` を `.env` にコピーして使います。`VITE_` で始まる値はブラウザに公開されるため、秘密情報は入れないでください。

| 変数 | 既定値 | 説明 |
|---|---|---|
| `VITE_BASEMAP_STYLE_URL` | OpenFreeMap positron | ベースマップのスタイルURL |
| `VITE_DEFAULT_MODE` | `auto` | `auto`（公開済みの実データ関係が0件ならデモ）/ `demo` / `real` |
| `VITE_ENABLE_GSI_GEOCODER` | `false` | `true` にすると国土地理院の住所検索を使う（入力した語が外部へ送信される） |
| `OVERPASS_URL` | overpass-api.de | 取込スクリプト用 |
| `INGEST_USER_AGENT` | — | 取込スクリプトのUser-Agent。連絡先を含めることを推奨 |

## 構成

```
src/domain/       ドメインモデル・表示判定・公開ゲート・検索（純粋関数。UIやSDKに依存しない）
src/map/          MapLibre による3D描画（建物ごとの feature-state 着色）
src/components/   検索・フィルター・概要カード
src/pages/        建物詳細・建物候補詳細・企業詳細・データ説明
scripts/ingest/   建物候補の取込（ソース別アダプター）
scripts/publish.ts 公開ゲートを通した公開データの生成
data/sources/     ソースのライセンス台帳
data/ingest/      建物候補のスナップショット・差分・実行記録
data/curated/     実データ：建物レコード・企業・関係・出典・変更履歴（現在は空）
data/demo/        架空のデモデータ
data/reports/     公開を差し止めた関係とその理由（非公開）
docs/             診断報告・SDK選定・データパイプライン設計
```

## 実データの投入手順

1. **建物レコード**を `data/curated/buildings.json` に追加します。`candidate_refs` に対応するOSM地物（例：`{"source_dataset":"osm","source_feature_id":"way/123"}`）を指定し、棟の判断根拠を `identity_note` に書きます。公開するときは `record_status: "published"` にします。
2. **企業**を `data/curated/companies.json` に追加します。`display_color.kind` は、公式ブランド色を出典で確認できた場合だけ `official_verified`（`source_id` は必須）にします。確認できない場合は `app_assigned` にします。赤系はフィルター状態色なので使いません。
3. **出典**を `data/curated/evidence.json` に追加します。URL、確認日（`accessed_at`）、根拠箇所（`locator`）、短い要約を必ず入れます。長文は転載しません。
4. **関係**を `data/curated/relationships.json` に追加します。最初は `verification_status: "under_review"` にします。
5. **レビュー**：人が出典を確認したら、関係を `verified`、`reviewed_by` と `reviewed_at` を記入、出典を `evidence_status: "verified"` にします。
6. `npm run publish:data` を実行し、差し止め理由を `data/reports/withheld-real.json` で確認します。
7. `data/curated/changelog.json` に変更履歴を追記します（`ChangeLogEntry` 形式）。

公開ゲートが自動で差し止める関係：未レビュー、出典なし／出典が未確認／URLなし、比率が範囲外、比率の対象が未設定、`other` で役割名なし、架空データ、非公開の建物・企業への関係。
出資比率は入力値をそのまま表示し、補完や100%への調整はしません。

## 運用・費用・ライセンス上の注意

- **OpenStreetMap（ODbL）**：画面に「© OpenStreetMap contributors」を表示しています。`public/data/candidates.geojson` はOSMの派生データベースなので、公開するとODbLで提供する義務が生じ得ます。企業関係データとの「集合著作物」としての扱いを含め、公開前に法務確認が必要です。
- **OpenFreeMap**：無料でAPIキー不要ですが、SLAはありません。本番ではタイルの自前ホスト（OpenMapTiles／PMTiles）か、有償プロバイダーへの切替を推奨します。
- **Overpass API**：公開インスタンスは小規模な取得専用です。全国規模の取得は地域抽出PBFで行います。
- **PLATEAU**：利用には出典表記と、加工した旨の明記が必要です。データセットごとの個別制約（測量法等）を確認してください。
- **秘密情報**：現構成には秘密鍵がありません。有料SDKを採用する場合、ブラウザにはドメイン制限付きの公開トークンだけを渡し、シークレットはサーバー側の環境変数で管理します。
- **費用**：現構成の外部費用は0円です（静的ホスティング費のみ）。有料地図SDK、DB、登記情報の取得を採用すると費用が発生します。
- **訂正窓口・規約・プライバシーポリシー**：未整備です（仕様§12の未決事項）。

## 実装状況

`docs/` と最終報告を参照してください。
