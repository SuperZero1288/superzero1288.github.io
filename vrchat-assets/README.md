# VRChat向けアセット

VRChat向けアセットの配布ページです。公開先は <https://superzero1288.github.io/vrchat-assets/> です。

配布ファイルと説明文の原本は [Zeroichiba-Workshop](https://github.com/SuperZero1288/Zeroichiba-Workshop) にあります。アセットを増やしたり直したりするときは Zeroichiba-Workshop を、ページの見た目や動きを変えるときはこのリポジトリを編集します。

| 場所 | 中身 |
|---|---|
| `index.html`・`catalog.css`・`catalog.js` | 配布ページ |
| `previews/` | 一覧と詳細で使う軽いプレビュー画像 |
| `scripts/` | プレビュー画像を作るスクリプト |
| `404.html` | `/vrchat-assets/` の中にないページを開いたときの表示（本体の 404 と同じ） |
| `tests/` | 自動テスト（Playwright） |

## 公開のしくみ

- `main` に入れると、GitHub Pages が `https://superzero1288.github.io/vrchat-assets/` に公開します。リポジトリの名前がそのままアドレスになるので、名前は変えないでください。
- 色・文字・ツールバー・検索などの共通デザイン（`/site/`）とアイコン（`/favicon.ico` など）は、本体の [superzero1288.github.io](https://github.com/SuperZero1288/superzero1288.github.io) にあるものをそのまま読み込みます。ガジェット向け（`/g/`）から来たときの見た目も、本体の `site/gadget-pages.css` にまとめてあります。
- 本体で `/site/` のファイルを変えて `?v=` の番号を上げたときは、ここの `index.html` と `404.html` の番号も同じにします。
- CSS や JS を変えたときは、読み込んでいるページの `?v=` の番号を上げます。

## 手元での確認とテスト

`npm run site` が、本体のサイトを `.site/` に取ってきて、その中の `/vrchat-assets/` をこのフォルダにつなぎます。

```sh
npm ci
npx playwright install chromium
npm run site
python3 -m http.server 8000 --directory .site   # http://127.0.0.1:8000/vrchat-assets/
```

テストは `npm test`（本体の最新版を取り直してから実行します）。`main` への変更・PR・毎週月曜の朝に、GitHub Actions でも同じテストが動きます。

## しくみ

`/vrchat-assets/` は `SuperZero1288/Zeroichiba-Workshop` の公開ツリーを読み込み（`catalog.js`）、`.cat` をカテゴリ、`.ast` をアセットとして表示します。`info.txt` が説明と導入条件、`Distribution/` 内のファイルが配布ファイルです。配布物そのものはここへコピーせず、GitHub上の原本へリンクします。

- `?category=…` / `?asset=…` でカテゴリ・アセットへの直接リンクが可能
- ブラウザの戻る／進むに対応し、一覧へ戻ると選択していたカードにフォーカスを復帰
- GitHub APIに接続できないときは、取得済みのツリーを利用できる場合に限り前回のカタログを表示（画像・説明・ダウンロードまでオフライン対応するものではありません）
- 説明の読み込みに失敗しても配布ファイルへのリンクは維持
- 前のデザインの配布ページは、本体のリポジトリの `legacy/vrchat-assets/` にあります。同じ仕組みの写しで、プレビュー画像はここの `previews/` を使います

## 軽量プレビューの更新

GitHubの原画像から、一覧用640px・詳細用1440pxのWebPを生成します。画像のGit blob SHAと一致するプレビューだけを使用し、原画像が更新された場合やプレビューがない場合は原画像へフォールバックします。原画像を開くリンクは維持しています。

```sh
python3 -m venv .venv
.venv/bin/pip install -r scripts/preview-requirements.txt
.venv/bin/python scripts/sync-catalog-previews.py
```

生成される `previews/manifest.json` とWebPを確認して、Gitへ追加してください。同じSHAの画像は再生成しません。配布リポジトリのファイルは変更しません。初回の3画像は、原PNG合計約27.5MBに対し、大小6枚のWebP合計約246KBになっています。

配布リポジトリの構成や原画像を変えたときは、テスト用データも更新します。

```sh
gh api 'repos/SuperZero1288/Zeroichiba-Workshop/git/trees/main?recursive=1' > tests/fixtures/catalog-tree.json
```
