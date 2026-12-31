# 不動産マップ（re-corp-map）

全国の建物を3Dの地図に出し、「この建物は、どの会社が持ち、開発し、設計し、建て、運営しているか」を調べられる日本語のサイトです。

**サイト：https://fudousanmap.pages.dev** （旧 https://re-corp-map.pages.dev も同じ内容で、新しい住所への案内が出ます）

## 今のサイト（2027年1月1日）

会社の情報がある建物は**約30万棟**、会社との関係は**約48万件**です。関係のうち約19万件は、入居している本店や店舗です。

### 地図

- 開くと、建物が立体で並ぶ地図が出ます。2D（真上から）と3Dの切り替え、回転、現在地への移動ができます。
- 会社が分かっている建物には色が付きます。色の分け方は、画面右下の「色の見方」で切り替えられます。

| 色の分け方 | 内容 |
|---|---|
| 売上ランク | 大手不動産会社40社を、売上で SSS（2兆円以上）から C（500億円未満）までの6段階に分ける。40社以外の会社は薄いピンク |
| 会社ごと | 三菱地所、三井不動産、住友不動産など、会社ごとの色で塗る。自治体・国の機関、財団・社団法人、JRグループもそれぞれ1色 |

- 色は、所有者、開発・建築主、運営などの会社で決まります。施工・設計・管理・入居だけが分かっている建物は「情報あり」の薄い色です。

### 探す・絞り込む

- **検索**：駅、建物名、企業名、所在地で探せます。
- **会社で絞り込む**：不動産会社、REIT、ゼネコンの種類から会社を選ぶと、その会社の建物だけが目立ちます。選んだ会社の建物は、現在地から近い順か高さ順の一覧でも見られます。
- **用途で絞り込む**：分譲、賃貸、オフィス、商業施設、ホテル、病院・医療、学校・大学、物流施設、官公庁・公共、工場、駅・交通、寺社・文化、スポーツ・レジャー、社宅・寮、高齢者住宅。
- **一覧のページ**：REIT、マンションブランド、オフィスビルブランド、計画中の建物、豆知識。

### 建物の情報

建物を押すとカードが開き、「詳細を見る」で詳しいページに進みます。

- 建物名、所在地、高さ、階数、竣工年（分かるもの）
- 会社：所有、運営、開発・分譲・建築主、設計、施工、管理、テナント
- 会社ごとの出典へのリンク
- 分からない項目は、「公開資料を調べたが見つからなかった」などの理由
- 動画で紹介された建物の豆知識（一部の建物）

会社の情報は、公開資料、各社の公式サイト、Wikidata、ウィキペディアなどから集めた**参考情報**です。人がすべてを確認したものではありません。位置や名前から推したものには「推定」、近くの別の棟から当てはめたものには「別の棟から」と出ます。

### 間違いの指摘

どの建物でも「誤りを指摘」から、建物名、会社、竣工年、高さ、階数などの間違いや不足を送れます。管理者が確かめ、採用したものをサイトに反映します。

### 料金と見られる件数

| | 会社の情報を見られる件数 | 料金 |
|---|---|---|
| ログインなし | 月20件 | 無料 |
| 無料会員 | 月100件。指摘が採用されると1件ごとに20件増える | 無料 |
| 有料プラン | 無制限 | 月980円（税込） |

件数は毎月1日に戻ります。表は初期値で、実際の値は管理ページから変えられます。解約と退会は、マイページから本人ができます。

### ページの一覧

| ページ | 場所 |
|---|---|
| 地図 | `#/` |
| 建物の詳細／建物を地図で示すリンク | `#/osm/way/…`／`#/sel/way/…` |
| 会社 | `#/company/…` |
| REIT／マンションブランド／オフィスビルブランド | `#/reits`／`#/brands/mansion`／`#/brands/office` |
| 計画中の建物／豆知識／データの説明 | `#/planned`／`#/trivia`／`#/about` |
| マイページ | `#/account` |
| 特定商取引法の表記／利用規約／プライバシーポリシー | `#/legal/tokushoho`／`#/legal/terms`／`#/legal/privacy` |
| 検索エンジン向けの建物・地域のページ | `/b/…`／`/area/…` |
| 管理（管理者だけ） | `#/admin` |

### 今の限界

- 会社の情報がない建物もたくさんあります。情報がないことは、「関係する会社がない」という意味ではありません。
- 高さ60m超の建物3,691棟のうち、名前が分かるのは3,069棟（83%）です。
- 地図の形は OpenStreetMap と国の3D都市モデル（PLATEAU）によるもので、実際の1棟と形が合わないことがあります。

## 出典とライセンス

- **OpenStreetMap（ODbL）**：画面に「© OpenStreetMap contributors」を出します。建物タイルなど OSM から作ったデータには、帰属表示と share-alike の条件が付きます。
- **PLATEAU**：出典と、加工したことを書きます。データごとの個別の制約も確認します。
- **OpenFreeMap**：無料でキー不要ですが、動作の保証はありません。
- **Overpass API**：小さな範囲の取得だけに使います。全国分は Geofabrik のデータを使います。
- **公開しない出典**：`data/sources/withheld-domains.json` の `domains` に入れたサイトを出典とする関係は、公開データから外れます。今は空で、何も外していません。規約で転載などを禁じている不動産ポータルは `candidates` に記録してあります。

---

## 開発用の説明

使っている技術は、React 19、Vite 8、TypeScript、MapLibre GL（地図）、PMTiles（全国の建物タイル）、vitest（テスト）です。サーバー側は Cloudflare Pages Functions、会員と指摘は Supabase、支払いは Stripe、全国タイルの置き場は Cloudflare R2 です。

### 起動とコマンド

```bash
npm install
npm run dev
```

ブラウザで http://localhost:5173 を開きます。`?mode=demo` または `?mode=real` でモードを固定できます。会員機能と全国タイルには、次の章の設定が要ります。

| コマンド | 内容 |
|---|---|
| `npm test` | 全テスト。PCが重いときは `npx vitest run --shard=1/2 --maxWorkers=2` と `2/2` に分ける |
| `npm run typecheck` | 型チェック |
| `npm run build` | 型チェックと本番ビルド（`dist/`） |
| `npm run publish:data` | `public/data/` を作り直す（約1分） |
| `npm run deploy:pages` | 設定の確認、ビルド、両サイトへの公開（10〜30分） |
| `npm run update` | 会社情報の候補をまとめて取り直す（後述） |
| `npm run tiles:japan` / `tiles:stats` | 全国の建物タイルを作る／数を数える |
| `npm run tiles:plateau` | PLATEAU の高さを全国タイルの建物に当てる |
| `npm run ingest:osm` / `ingest:plateau-catalog` | 初期エリアの建物候補／PLATEAU の配信情報を取る |
| `npm run build:demo` / `data:all` | 架空のデモデータを作る／続けて `publish:data` も行う |

### 環境変数

設定ファイルは `.env`、`.env.local`、`.env.production` で、どれも git に入っていません。**無いまま公開すると、会員機能が「準備中」になり、建物の色と高さが消えます。** ひな形は `.env.example` です。

`VITE_` で始まる値はブラウザに公開されます。秘密の鍵は入れないでください。

| 変数 | 既定値 | 説明 |
|---|---|---|
| `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` | （空） | 会員機能の接続先。公開用の anon キーだけを使う。公開に必須 |
| `VITE_NATIONAL_TILES_URL` | （空） | 全国の建物タイルのURL。公開に必須。空だと全国の建物は「表示のみ」 |
| `VITE_REQUIRE_LOGIN` | （空） | `true` で会員限定にし、ログインするまで地図を見せない |
| `VITE_DEFAULT_MODE` | `auto` | `auto` / `demo` / `real` |
| `VITE_BASEMAP_STYLE_URL` | OpenFreeMap positron | 背景地図のスタイル |
| `VITE_ENABLE_GSI_GEOCODER` | `false` | `true` で国土地理院の住所検索を使う（入力した語が外部へ送られる） |
| `VITE_ENABLE_GSI_REVERSE_GEOCODER` | `true` | タップした地点の町丁目を国土地理院で調べる（緯度経度が外部へ送られる）。`false` で停止 |
| `NATIONAL_TILES_DIR` | （空） | 開発サーバーが `/tiles/` として配信するフォルダ |
| `OVERPASS_URL` / `INGEST_USER_AGENT` | overpass-api.de / — | 取り込みスクリプト用 |

次はサーバー側の値です。Cloudflare Pages の設定にだけ入れ、ファイルやチャットには書きません。

`SUPABASE_URL`、`SUPABASE_ANON_KEY`、`SUPABASE_SERVICE_ROLE_KEY`、`STRIPE_SECRET_KEY`、`STRIPE_WEBHOOK_SECRET`、`STRIPE_PRICE_ID`、`APP_URL`、`ADMIN_EMAILS`

### フォルダ

```
src/domain/        データの型、判定、会社名・色・検索の決まり（画面に依存しない）
src/map/           MapLibre の3D描画
src/components/    検索、絞り込み、建物カード、指摘
src/pages/         詳細、一覧、マイページ、管理ページ、法務ページ
src/auth/ src/plan/ src/seo/   会員、無料の件数、検索エンジン向け
functions/         サーバー側（支払い、退会、管理、閲覧数、/b/・/area/ のページ）
scripts/           取り込み（ingest）、タイル（tiles）、高い建物（tall）、公開データ（publish.ts）など
supabase/          Supabase に流す SQL とメールのひな形
ops/               定期更新の道具（使い方は ops/README.md）
data/focus/        調べた会社の情報。research.json が本体、pending は候補
data/curated/      ブランド、建物名、位置、除外などの手で直す表
data/ingest/       自動で取った候補と実行記録
data/stats/        件数の日ごとの記録
public/data/       サイトが読む公開データ（publish.ts が作る。手で直さない）
tests/ docs/       テスト、資料
```

git の外の置き場は2つです。大きなデータと途中の結果は `../re-corp-map-work`、公開専用の作業コピーは `../rcm-deploy` にあります。

### 会社の情報を足す

1. 1棟・1項目ずつ「建物名 施工会社」の形で調べます。推測の社名は使いません。
2. 小さな JSON を作り、`node scripts/focus/merge-research.mjs <ファイル> <日付>` で `data/focus/research.json` に入れます。形は同じファイルにある既存の建物にそろえます。
3. `npm run publish:data` で公開データを作り直します。
4. 建物を新しく足したときは、`node scripts/hints/missing-places.mjs <出力>` で位置のない建物を探し、`scripts/hints/fill-places.ts` で埋めてから、もう一度3を行います。

| 表（`data/curated/`） | 中身 |
|---|---|
| `brands.json` | 建物名のシリーズと会社の対応 |
| `name-overrides.json` | 確かめた建物名（1棟1行の書式を崩さない） |
| `building-places.json` | 建物の位置 |
| `relation-exclusions.json` | 間違いと分かった会社を隠す表（元の記録は消さない） |
| `planned-buildings.json` | 計画中の建物 |
| `height-placeholders.json` | 誤り・仮の値と分かった高さ |

利用者の指摘を管理者が反映した内容は、Supabase の `building_overrides` にあり、サイトを開くたびに重ねて表示します。

守ること：

- 架空の会社関係・出資比率・施工実績を載せない。出典のない関係は出さない。
- 不動産ポータル・仲介サイトの巡回や一括取得はしない。自動アクセスを断るサイトや画像認証を避けて通らない。
- 住所は番地まで分かるときだけ使う。

### 公開する

1. `npm run typecheck` と全テストを通します。
2. 自分が変えたファイルだけをコミットし、`git push origin HEAD:master` します。
3. [公開前のルール](docs/公開前のルール.md) を最初から最後まで読みます。
4. `git -C ../rcm-deploy checkout --detach <コミット>` のあと、`../rcm-deploy` で `npm run deploy:pages` を実行します。同時に2つ流しません。
5. 本番を `https://fudousanmap.pages.dev/?nocount=1` で開き、ログイン画面、建物の色と高さ、詳細ページ、エラーがないことを確かめます。

最初の準備（Cloudflare Pages と R2）は [公開手順](docs/公開手順.md) にあります。

### 全国の建物タイル

全国の建物を OSM の番号（`way/123` など）で1棟ずつ選べるようにするデータです。タップできる建物の条件は `src/domain/candidateRules.ts` にあり、変えてもタイルの作り直しは要りません。

1. Planetiler を `../re-corp-map-work/tools/planetiler.jar` に、Geofabrik の日本のデータを `../re-corp-map-work/osm/` に置きます。Java 21 以上が要ります。
2. `npm run tiles:japan` を実行します。入力のファイル名は `package.json` に書いてあるので、新しいデータに合わせて直します。
3. 手元で見るときは `.env.local` に `VITE_NATIONAL_TILES_URL=/tiles/japan-buildings.pmtiles` と `NATIONAL_TILES_DIR=../re-corp-map-work/out` を入れます。
4. 本番では R2 に置きます。**同じファイルを `../re-corp-map-work/out/` にも残してください。** 公開のとき、街なかのタイルを速い置き場へ写すのに使います。

### 自動更新

AI は使わないので、何度動かしてもトークンはかかりません。

- **定期更新（`ops/`）**：タスクスケジューラの `re-corp-map-update` が毎日10時に `C:\fudousan-map\re-corp-map\ops\auto.cmd` を動かします。このフォルダは本体（`Downloads\re-corp-map`）とは別です。期限が来た取得元の取得と点検までを行い、反映と公開は人が行います。使い方は [ops/README.md](ops/README.md) にあります。
- **まとめて取り直す（`npm run update`）**：Wikidata、公式サイト、J-REIT、ゼネコンの施工実績などを取り直し、公開データとビルドまで作ります。前回の全国更新から30日以上たっていれば、全国タイルも作り直します（`-- --full` で強制、`-- --no-full` で抑止）。結果は `data/ingest/update-runs.json` に残ります。サイトへの公開はしません。

### 会員・支払いの仕組み

- 認証は Supabase Auth です。確認メールの戻り先は、Supabase の Authentication → URL Configuration に公開URLを登録します。
- 表と関数は `supabase/*.sql` を Supabase の SQL Editor で流して作ります。
- 会員登録で預かるのはメールアドレスとパスワード（Supabase 側でハッシュ化）です。ほかに契約、閲覧数、指摘などの記録を保存します。
- 退会はマイページから本人ができます。有料プランが続いていれば、先に Stripe の契約を解約してから会員登録を消します。
- 販売者の連絡先などは `src/pages/Legal.tsx` の `LEGAL_INFO` にあります。

### 豆知識（動画の発言）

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
