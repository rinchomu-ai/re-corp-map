# 公共施設 Phase 1（母集団データの収集）

仕様書 v1.5「G. 公共施設・財団法人運営施設の一括データ収集計画」G.6 Phase 1 のスクリプト。

## 他のセッションへの注意（必ず読む）

- `data/public-facilities/candidates.json` は候補（すべて未確認）。2026-11-20 のユーザー指示で、建物を特定できた施設だけ `map-buildings.json` 経由で地図に出している（設置者＝role other・ラベル「設置者」、指定管理者＝role operator）。`research.json` には入れない。
- 関係はすべて `verification_status: 未確認`。品川区の報告書から来たものは「候補者選定」の段階で、**議会の指定議決は確認していない**。
- **設置者 ≠ 所有者 ≠ 指定管理者**。設置者は一覧を公表した自治体。所有者は記録しておらず、設置者で埋めない。
- 法人種別「共同事業体（名称から推定）」は名称だけからの推定。構成団体は取っていない。
- 施設種別（`facility_category`）は施設名のキーワードからの推定。
- 個人名（代表者・選定委員）は取らない。parse.py もその節は読まない。
- 秋田県のデータカタログは robots.txt で `/api/` が禁止（Crawl-delay 10）。sources.json の直接ダウンロードURLを使う。API を叩かない。
- 全国公立文化施設名簿は有料の冊子のみ。取得しない。
- 総務省の調査は集計値のみ。施設データを作らず `population_reference` の件数だけ使う。

## 実行（re-corp-map 直下から）

```
python -E -P scripts/public-facilities/collect.py      # 取得（未取得分のみ。--force で取り直し、--only=id,id で絞る）
python -E -P scripts/public-facilities/parse.py        # 解析（--only=id,id 可）
python -E -P scripts/public-facilities/normalize.py    # candidates.json を作る
python -E -P scripts/public-facilities/geocode.py      # 座標・住所（OSM 名称一致＋地理院）。OSM 読み込みは新しい施設名だけ、1回約40分
npx tsx scripts/public-facilities/to-map.ts            # 地図の建物に結び付け → map-buildings.json（publish.ts が読む）
python -E -P scripts/public-facilities/osm_index.py     # OSM の施設名索引（初回・OSM 更新時のみ。約3分）。geocode.py が使う
npx tsx scripts/public-facilities/jawiki-facilities.ts # ウィキペディアの施設記事（博物館・図書館・体育館など）の設置者・運営・所有・施工 → jawiki-facilities.json
```
- 一覧を足すとき：`index-pages.json` に自治体の指定管理者ページ（または一覧ファイルのURL）を足して `discover.py` → `collect.py` → `parse.py`。
- normalize.py は candidates.json を作り直すので、その後は必ず geocode.py と to-map.ts も流す。

- 必要ライブラリ：`pdfplumber`、`openpyxl`（`python -m pip install --user pdfplumber openpyxl`）。`-I` を付けると user site が読めず失敗するので `-E -P` を使う。
- 作業ファイルは `%TEMP%\public-facilities\`（raw/ 取得物・_log.json、parsed/、text/ は PDF 文字抽出キャッシュ）。リポジトリには入れない。
- 取得は robots.txt と Crawl-delay を確認し、同一ホストに 1.5 秒以上の間隔を空ける（common.py）。
- 品川区の大きな画像PDFは初回の文字抽出に数分かかる。

## 資料を足すとき

`sources.json` に1件追加する。`kind` は次のいずれか。

- `designation_list`：指定管理者一覧の表（pdf/xlsx/csv）
- `selection_report`：選定結果報告書（品川区の書式向け）
- `facility_list`：住所補完用の公共施設オープンデータ
- `reference`：集計値のみの資料

`id` は資料が変わったら新しくする（例：`-r9-0401`）。古い資料は消さずに残す。指定管理者が交代したら、過去の関係を消さず期間付きで並べる（normalize.py が同じ施設にまとめる）。
