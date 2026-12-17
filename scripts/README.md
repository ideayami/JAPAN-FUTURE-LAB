# scripts

- `fetch-statistics.mjs` — 統計ダッシュボード（総務省統計局、登録不要）のWebAPIから都道府県別総人口と高齢化率（65歳以上割合）を取得し、`public/data/statistics/population.json` と `aging.json` をDataset形式で書き出す。実行: `npm run fetch-data`。系列コードはメタ情報APIの検索結果から特定し、特定できない場合はエラー終了する（データをでっちあげない）。e-Stat APIを使う場合の拡張点として環境変数 `ESTAT_APP_ID` を読む関数を用意しているが、IDはログやファイルに出力しない。
