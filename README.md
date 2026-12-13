# 建物と企業マップ（re-corp-map）

全国の建物を3D地図で表示し、建物ごとに運営・所有・開発・設計・施工などの関係企業を調べるWebサービスです。公開URLは https://fudousanmap.pages.dev です（旧 https://re-corp-map.pages.dev も同じ内容を配信し、案内を出す）。

今の状態（2026-11-29）：

- 公開資料・公開データから集めた会社の関係 約13.7万件（建物 約9.7万棟）を公開しています。位置や名前から推した関係には「推定」の印を付けています。
- 会員登録・ログイン（Supabase）、有料プラン（Stripe の月額980円。テスト環境で申し込み〜解約まで確認済み、本番は審査中）、月ごとの無料件数の制限、管理ページ（#/admin）があります。
- 特定商取引法の表記・利用規約・プライバシーポリシーのページ（#/legal/…）があります。販売者名などは `src/pages/Legal.tsx` の `LEGAL_INFO` に入れます。
- 全体の構成・情報源と件数・ファイルの置き場所・運用手順は、設計書（Claude Docs「re-corp-map 設計書・仕様書」）にまとめています。

以下の「起動」以降は開発用の説明です。最初期（MVP）の記述が残っている部分があります。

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
| `npm run tiles:japan` | 全国の建物候補タイル（PMTiles）を生成（要 Java 21+、Planetiler、日本のOSM抽出PBF。後述） |
| `npm run tiles:stats` | 全国タイルの建物数・タップ対象数を実測し `data/reports/national-tiles-stats.json` に出力 |

## 環境変数

`.env.example` を `.env` にコピーして使います。`VITE_` で始まる値はブラウザに公開されるため、秘密情報は入れないでください。

| 変数 | 既定値 | 説明 |
|---|---|---|
| `VITE_BASEMAP_STYLE_URL` | OpenFreeMap positron | ベースマップのスタイルURL |
| `VITE_DEFAULT_MODE` | `auto` | `auto`（公開済みの実データ関係が0件ならデモ）/ `demo` / `real` |
| `VITE_ENABLE_GSI_GEOCODER` | `false` | `true` にすると国土地理院の住所検索を使う（入力した語が外部へ送信される） |
| `VITE_ENABLE_GSI_REVERSE_GEOCODER` | `true` | 建物をタップしたとき国土地理院の逆ジオコーダで住所（町丁目まで）を表示する（タップ地点の緯度経度が外部へ送信される）。`false` で停止 |
| `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` | （空） | 会員登録・ログイン（Supabase Auth）の接続先。anon（公開用）キーのみ。未設定なら会員機能は「準備中」表示で外部送信なし |
| `VITE_NATIONAL_TILES_URL` | （空） | 全国の建物候補タイルのURL。例 `/tiles/japan-buildings.pmtiles`。空なら全国は「表示のみ」 |
| `NATIONAL_TILES_DIR` | （空） | 開発・プレビューサーバーで `/tiles/` として配信するフォルダ（Range対応） |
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

## 全国の建物（形状のみ）

全国の建物は2段構えで表示します。

| 状態 | 条件 | できること |
|---|---|---|
| 表示のみ | `VITE_NATIONAL_TILES_URL` が空 | ベースマップ（OpenFreeMap）の建物を3D表示。同じ高さの建物が1地物に統合されているため1棟ずつは選べない |
| 1棟ずつ選択可 | 全国タイルを生成して URL を設定 | 全国の建物を OSM ID（`way/123` 等）で識別し、タップ→ハイライト→カード→詳細ページ |

すべての建物を表示しますが、**建物候補としてタップできるのは条件に合う建物だけ**です（住宅・小規模・学校・寺社などは表示のみ）。
条件は `src/domain/candidateRules.ts` にまとめており、変更してもタイルの再生成は不要です。

全国タイルの作り方（2026-11-04 実績：日本全国 2.6GB の PBF から約2分半、出力 821MB）:

1. Planetiler（`planetiler.jar`、GitHub onthegomap/planetiler）と、Geofabrik の日本抽出（`japan-YYMMDD.osm.pbf`）を `../re-corp-map-work/` に置きます。
2. `npm run tiles:japan` を実行します（パスは `package.json` で調整してください）。
3. `.env.local` に `VITE_NATIONAL_TILES_URL=/tiles/japan-buildings.pmtiles` と `NATIONAL_TILES_DIR=../re-corp-map-work/out` を設定し、開発サーバーを再起動します。

本番では、PMTiles をオブジェクトストレージ（Cloudflare R2、S3 等。HTTP Range 対応が必要）に置きます。
タイルは OSM の派生データベースなので、**ODbL の帰属表示と share-alike 条件**が適用されます。

## 企業関係の自動取得（すべて「未検証の参考情報」）

| スクリプト | 内容 |
|---|---|
| `scripts/ingest/wikidata-relations.ts` / `wikidata-japan.ts` | Wikidata の所有者・運営者・施工者など（初期エリア／全国） |
| `scripts/ingest/crawl-portfolios.ts` | 不動産会社・REIT の公式サイトを1社ずつ巡回し、物件一覧（物件名・所在地）を取得。robots.txt を守り1.2秒に1回、1社最大80ページ |
| `scripts/ingest/jawiki-revenue.ts` / `wikidata-revenue.ts` / `wikidata-industry.ts` | 会社の売上高・業種（企業ボタンの並び順専用） |

物件と地図の建物の照合は、所在地があれば国土地理院の住所検索→座標を含む建物、なければ全国の建物名と完全一致かつ同名1棟の場合のみ（`scripts/lib/locate.ts`）。

## 自動更新

`npm run update` で、企業関係の候補と会社情報を取り直し、公開データを作り直します。
前回の全国更新から30日以上たっていれば、日本全国の OSM を最新版にダウンロードし、全国タイルと建物名索引も作り直します（`--full` で強制、`--no-full` で抑止）。
AI は使わないので、何度実行してもトークンはかかりません。各工程の成否は `data/ingest/update-runs.json` に記録されます。

週1回（日曜3:00）自動で実行するには、次のコマンドで Windows のタスクスケジューラに登録します（PC が起動している必要があります）。

```bash
schtasks /Create /SC WEEKLY /D SUN /ST 03:00 /TN re-corp-map-update /TR "C:\Users\Owner\Downloads\re-corp-map\scripts\update.cmd"
```

解除するときは次のコマンドです。

```bash
schtasks /Delete /TN re-corp-map-update /F
```

所要時間の目安：毎週の更新は約1.5〜2.5時間（Wikidata 全国 約1時間、公式サイト巡回 約20〜90分）。全国更新を含む月は、ダウンロード（2.6GB）とタイル生成で数十分増えます。

## 自分の端末（スマホ等）から開く

このPCで本番版を配信し、Tailscale Serve で**同じ Tailscale アカウントの端末だけ**に公開しています（他人は開けません。未検証の参考情報を外部に公開しないため）。

- リンク：https://desktop-l9540sa.tail323dc7.ts.net/
- 条件：このPCが起動していて、配信サーバー（`scripts/serve.cmd`）が動いていること。見る側の端末で Tailscale がオンになっていること
- Tailscale Serve の設定はPCを再起動しても残ります。配信サーバーは再起動後に `scripts/serve.cmd` を実行し直します（ログオン時に自動で起動したい場合は、`scripts/serve.cmd` のショートカットをスタートアップフォルダ `shell:startup` に置きます）
- 週1回の自動更新（`npm run update`）の最後に本番ビルドを作り直すので、配信中の地図にも新しいデータが反映されます
- 共有をやめるとき：`tailscale serve --https=443 off`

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

## 会員登録・ログイン

右上の人のアイコン（`#/account`）から、メールアドレスとパスワードで会員登録・ログイン・パスワード再設定ができます。認証は Supabase Auth（無料枠あり）を使います。

1. https://supabase.com でプロジェクトを作成する（アカウント作成は利用者自身で行う）
2. Project Settings → API の「Project URL」と「anon public」キーを `.env.local` の `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` に設定する
3. Authentication → URL Configuration の Site URL / Redirect URLs に公開URL（例: `https://example.com/`）を追加する（確認メール・再設定メールの戻り先）
4. `npm run build` し直す

- service_role キーはブラウザに置かない（サーバー側の環境変数でのみ扱う）
- 保存されるのはメールアドレスとパスワード（Supabase 側でハッシュ化）のみ
- 退会（アカウント削除）は秘密鍵が必要なため、現状は Supabase の管理画面から行う

## 公開しない出典

`data/sources/withheld-domains.json` に挙げたサイト（利用規約で転載・第三者提供・無断の商用利用を禁じている、または規約を確認できていない不動産ポータル・仲介サイト）を出典とする関係を、公開データ（`public/data`）から除外する仕組みです（`npm run publish:data` のときに除外）。現在は `domains` が空で、何も除外していません。除外の候補（規約で転載・第三者提供を禁じる不動産ポータル等）は `candidates` に記録してあります。

## 豆知識（動画の発言）

建物カード（地図で建物をタップしたとき）と全国の建物の詳細ページに、その建物の「豆知識」を出します。一覧は `#/trivia`（凡例の「豆知識の一覧」）。どれも**動画内の発言・未確認**として表示し、出典として動画URLと時刻（その時刻から再生するリンク）を付けます。

- 元データ：`data/curated/trivia.json`（手で編集する）
- 配信：`public/data/trivia.json`（`npm run publish:data` のとき、または `npx tsx scripts/trivia/build.ts` で検査して書き出す）
- 型と検査：`src/domain/trivia.ts`（テスト `tests/trivia.test.ts` が元データも検査する）

データの形：

```json
{
  "videos": {
    "<YouTubeの動画ID>": { "title": "動画タイトル", "url": "https://www.youtube.com/watch?v=<ID>", "added_at": "YYYY-MM-DD", "note": "任意" }
  },
  "items": [
    { "id": "<動画ID>-01", "cids": ["way/123"], "name": "建物名", "text": "発言の要約", "video": "<動画ID>", "t": "mm:ss", "place_note": "任意" }
  ]
}
```

動画の文字起こしから足す手順：

1. `videos` に動画を1件足す（ID・タイトル・URL・追加日）。
2. 文字起こしから建物についての発言を拾い、1話題1件で `items` に足す。`t` は文字起こしの時刻見出し（その発言を含む区切りの頭）。
   - 自動字幕は誤字が多いので、建物名・会社名は正式名に直して**要約**する（長い引用はしない）。
   - 個人名（出演者・住民・有名人）は入れない。発言者の住居歴など個人の話も入れない。
   - 断定せず「〜と紹介」「〜との発言」で書く。7割がた合っていそうなら載せてよい（未確認として出る）。
3. `cids` に地図の建物ID（OSM の `way/…` / `relation/…`）を入れる。探し方は、`data/focus/*.json` の `rows`（名前・位置）→ 全国タイルの名前（`scripts/lib/locate.ts` の `TileLocator`）→ 住所を国土地理院で座標にして `TileLocator.at()`、の順。複数棟の話は複数入れてよい。特定できなければ `cids: []` にして `place_note` に理由を書く（一覧には「地図の建物は未特定」で出る）。
4. `npx tsx scripts/trivia/build.ts` で検査・書き出し（件数が出る）→ コミット → 公開。
