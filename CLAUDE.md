# re-corp-map の作業ルール

- ビルド・公開（deploy）の前に、必ず `docs/公開前のルール.md` を読むこと。`.env.local` と `.env.production`（git に入っていない）が無いと、会員機能が「準備中」になり建物の色・高さが消える。
- 公開は `npm run deploy:pages`（先に設定の確認が動く。新サイト fudousanmap と旧サイト re-corp-map の両方へ出す）。公開後は本番を開いて、会員機能・色・高さを確かめるまで「公開した」と言わない。
- 返答は日本語。
