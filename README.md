# ハース（Hearth）

招待を受けた人だけが使える、写真を共有するための Web アプリケーション。
写真の投稿、フォロー・いいね・コメント、通知、検索、1 対 1 のメッセージ（運営者にも読めないよう暗号化）ができる。

- 公開している URL: https://hearth-app.tsuguchi.workers.dev （招待を受けた人だけが登録できる）
- メッセージは、電気通信事業法の届出が要るかを確かめるまで、本番では止めている（PUBLISHING.md の 7 章）
- これから作るもの: 24 時間で消える投稿と、定時の片付け（使われなかった写真・90 日たった通知・期限の切れた招待）

- 要件: [REQUIREMENTS.md](REQUIREMENTS.md)
- デザインの方針: [DESIGN.md](DESIGN.md)
- データ構造と暗号化の設計: [DATA_MODEL.md](DATA_MODEL.md)
- 利用規約: [TERMS.md](TERMS.md)、プライバシーポリシー: [PRIVACY_POLICY.md](PRIVACY_POLICY.md)
- 公開の手順: [PUBLISHING.md](PUBLISHING.md)

## スクリーンショット

画面の人や写真、文章は、練習用の Firebase（Emulator）に入れた見本です。写真は、プログラムで描いた風景の絵です。

### タイムライン

フォローしている人の投稿（「フォロー中」）と、みんなの投稿（「みんな」）を切り替えて見る。いいねはハートの塗りと件数で示し、説明文の「#」のタグは検索へのリンクになる。

<img src="docs/screenshots/timeline.png" alt="パソコンで見たタイムライン。左に画面の切り替え（通知に未読 3 件の印）。なつさんの夕焼けの海の写真に、いいね 3 件、説明文「海辺の夕焼け。光の道がきれいに出ました。 #夕焼け #海」、コメント 3 件。その下に、はるさんの山の写真（2 枚のうち 1 枚目）" width="640">

### コメント

投稿ごとにコメントを開いて読み書きする。自分のコメントは削除でき、ほかの人のコメントは通報できる。

<img src="docs/screenshots/post-comments.png" alt="なつさんの夕焼けの投稿を開いた画面。コメントが 3 件並ぶ: あきさん「光の道がまっすぐで、すてきですね。」、はるさん「色がとてもきれいです。どこの海ですか？」、なつさん「ありがとうございます。近所の海岸です。」" width="640">

### プロフィール

自己紹介、投稿・フォロー・フォロワーの数と、投稿の小さな写真の一覧。フォローやメッセージを送るボタン、ブロック・通報のメニューもここにある。

<img src="docs/screenshots/profile.png" alt="あきさんのプロフィール。自己紹介「季節の花や紅葉を追いかけています。」、投稿 8・フォロー 2・フォロワー 2。花畑や紅葉、夕焼けの海、夜の海、山などの写真が 3 列の正方形で並ぶ" width="640">

### スマホ

スマホの幅でも、パソコンと同じ機能を使える。端末の設定に合わせて、暗い表示にも切り替わる。

<table>
  <tr>
    <td><img src="docs/screenshots/mobile-new-post.png" alt="スマホで見た投稿の画面。紅葉と花畑の写真 2 枚を選び、1 枚目の説明（代替テキスト）に「赤や黄色に色づいた木々と、夕方の空」と入力している。並べ替えと取り除くボタンがある" width="240"></td>
    <td><img src="docs/screenshots/mobile-notifications.png" alt="スマホの暗い表示で見た通知の画面。「新着」の印が付いた、あきさん・なつさんからのいいねとコメントの通知 3 件と、フォローや招待での登録の通知が並ぶ" width="240"></td>
    <td><img src="docs/screenshots/mobile-messages.png" alt="スマホで見た、なつさんとのメッセージの画面。「メッセージは、送る前にこの端末で暗号化します」の説明の下に、なつさんからの誘いのメッセージと、雪山の写真を添えたはるさんの返事が並ぶ" width="240"></td>
  </tr>
  <tr>
    <td>投稿（写真ごとの説明を書ける）</td>
    <td>通知（暗い表示）</td>
    <td>メッセージ（端末ごとの鍵で暗号化。本番ではまだ止めている）</td>
  </tr>
</table>

## 使っているもの

- 画面: React + TypeScript + Vite、Tailwind CSS v4、Radix Primitives、Lucide（アイコン）
- 書体: Noto Sans JP（本文）、Zen Maru Gothic（ロゴ）。`@fontsource` でサイトの中に置いて配る
- ログインとデータ: Firebase Authentication、Cloud Firestore
- サーバー側の処理と配信: Cloudflare Workers（`worker/`）。Firebase の操作は REST API を直接呼ぶ

## 開発の始め方

Java（Firebase Emulator が使う）と Node.js が必要。

1. `npm install`
2. `.env.example` を `.env.local` に、`.dev.vars.example` を `.dev.vars` にコピーする（そのままで Emulator につながる）
3. `npm run emulators` で Firebase Emulator を起動する（管理画面は http://127.0.0.1:4100）
4. 別のターミナルで `npm run seed` を実行すると、招待のリンクが 1 つ出る
5. 別のターミナルで `npm run dev` を実行し、出てきた招待のリンクを開いて登録する（Workers も同じ開発サーバーで動く）

- 開発サーバーの番号が `5173` でないときは、`APP_URL=http://localhost:番号 npm run seed` のように渡す
- 確認メールは実際には送られない。Emulator の管理画面の Authentication か、`http://127.0.0.1:9199/emulator/v1/projects/demo-hearth/oobCodes` に出るリンクを開くと、確認が済む
- Emulator のポートは、家計簿アプリと同時に動かせるよう、既定とずらしている（Auth 9199、Firestore 8180、管理画面 4100）
- 写真を置く R2 は、開発中は手元で動く模擬の R2 を使う（Cloudflare のアカウントは要らない）。置いた写真は `.wrangler/` に残る
- 写真は、Workers が出す cookie（1 時間）を確かめてから `/photos/{ID}/{full|thumb}` で返す。cookie の署名の鍵は `.dev.vars` の `SESSION_SECRET`

## コマンド

- `npm run dev`: 開発サーバー（画面と Workers）
- `npm run build`: 本番用に組み立てる
- `npm run lint`: コードの点検
- `npm test`: Workers の処理（登録・写真・投稿・cookie）と Security Rules のテスト（Emulator を自動で起動・終了する。R2 は模造品を使う）
- `npm run emulators`: Firebase Emulator を起動する
- `npm run seed`: Emulator に全体の設定と招待を 1 件作る
- `npm run deploy`: 本番用に組み立てて Cloudflare に公開する（手順は PUBLISHING.md）
- `npm run deploy:rules`: Security Rules とインデックスを本番の Firebase に反映する
- `npm run admin -- メールアドレス`: Emulator で、その人に運営者の印（admin）を付ける。付けた後にページを読み込み直すと、「運営者の画面」が出る

## 見本版

ログインせずに、だれでも試せる版。開くとすぐ「ゲスト」としてタイムラインが出る。架空の 4 人（なつ・はる・あき・ふゆ）の投稿・コメント・メッセージが入っていて、ゲストが投稿やメッセージをすると、少しあとに架空の人からいいねや短い返事が届く（毎回ではない）。

- 作り方: 本番のソースは変えず、組み立てるときに Firebase と一部のモジュール（API・メッセージの暗号化・端末の鍵など）を `src/demo/` の見本用に差し替える（`vite.demo.config.ts`）。画面の文のうち、暗号化や通報の送り先を説明しているものも、見本版の説明に差し替える
- データ: このブラウザの中だけに保存し、どこにも送らない（localStorage の `hearth-demo:v1`、写真は IndexedDB）。画面のいちばん上の帯の［最初の状態に戻す］で、見本の状態に戻る
- 見本の写真: `scripts/demo/draw_photos.py`（Python・NumPy・Pillow）で描いた風景の絵 15 枚（`src/demo/photos/`）。`python scripts/demo/draw_photos.py` で描き直せる
- `npm run dev:demo`: 見本版の開発サーバー（http://localhost:5311 。Emulator は要らない）
- `npm run build:demo`: 見本版を `dist-demo/` に組み立てる
- `npm run test:demo`: 見本版の置き場・API・返事の仕組みのテスト（`tests-demo/`。Emulator は要らない）
- `npm run deploy:demo`: 見本版を組み立てて、本番とは別の Worker（`hearth-demo`、設定は `wrangler.demo.jsonc`）に公開する。画面のファイルを配るだけで、API・R2・Firebase は使わない

本番との違い:

- ログイン・登録・メールアドレスの確認・プロフィールを決める画面はない（その URL を開くと、タイムラインに移る）
- ログアウト・アカウントの削除・招待のリンクの作成・通報・メッセージの端末を外す操作は、押すと「見本版では使えません」と知らせる。運営者の画面はない
- メッセージは暗号化せずに保存する。本番では止めているメッセージも、見本版では使える
- 利用規約とプライバシーポリシーは、見本版の説明（`src/demo/legal/`）に差し替える

## ブランチの使い方

| ブランチ | 役割 |
|---|---|
| `main` | 本番。公開しているものと同じ状態にする。直接はコミットしない |
| `develop` | 開発。作業のブランチをここにまとめ、確かめてから `main` に入れる |
| `feature/〇〇`・`fix/〇〇` | 作業ごとのブランチ。`develop` から切り、終わったら `develop` に入れる |

流れ:

1. `develop` から作業のブランチを切る（例: `git switch -c feature/invite develop`）
2. 作業を終えたら、`develop` に向けてプルリクエストを出して入れる
3. 公開するときは、`develop` から `main` に向けてプルリクエストを出して入れ、`main` から公開する
