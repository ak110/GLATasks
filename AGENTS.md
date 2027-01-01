# AGENTS.md: glatasks

GLATasksの開発担当はタスク・タイマー・アラーム・翻訳・カロリーを扱うWeb/PWAで、利用者のデータと画面の動作を保つ。
目的・要件・選好・認可やユーザー固有の値が不明ならユーザーに確認し、その範囲内での技術手段は担当が選ぶ。

機能を足すか、不具合を直すか、どこまで備えるかは、[目的と、できなくてよいこと](docs/PRODUCT.md)を読んで決める。
画面の見た目は[見た目の方針](docs/DESIGN.md)、攻撃や秘密の扱いにどこまで備えるかは[安全の方針](docs/SECURITY.md)を読んで決める。

## 作業に必要な規範

変更に関わる契約を確認するため、該当する作業を始める時に次のスキルを起動する。

- コード・スクリプト・CI設定を書く・直す前に、`agent-basics:coding-standards`「実装の共通基準」を読む（言語別の資料は、同スキル「適用する基準の選び方」の表に当たる時に読む）
- テストコードを書く・直す前と、検証方法を選ぶ前に、`agent-basics:testing-standards`を読む
- 画面・通知を書く・直す前に、`agent-basics:ui-ux-standards`を読む
- 設計を決める・見直す前に、`agent-basics:design-standards`を読む
- 文書・コメント・画面などの文言を書く・直す前に、`agent-basics:writing-standards`を読む
- レビューする時は`agent-basics:review-standards`を使う
- 受けた指摘の採否を決めて直す時は`agent-basics:reviewee-standards`を使う
- Svelte、TypeScript、CSS、tRPC、画面状態、Vitestの編集では`sveltekit`で実装規約を確認する
- 手続きの追加、スキーマの拡張、新しい場所からの呼び出し、表示範囲や表示種別の意味の変更では`add-trpc-procedure`で入出力と同期をそろえる
- `app/tests/`の編集とE2Eの診断・再実行では`e2etest`を使い、画面操作と証拠取得では`verify`を使う
- 未送信の操作・下書き・仮IDの確定を変える時は`outbox-state-check`で有界網羅テストを実行する
- タイマーの保存状態・満了監視・並行操作を変える時は`timer-state-check`で有界網羅テストを実行する
- MCPのOAuthコード交換・トークン更新や検証を変える時は`oauth-grant-check`で発行時の権限を確認する

導入・依存更新・DB運用は[開発手順](docs/development/development.md)、ターゲット一覧は`make help`を参照する。
責務、通知、認証、難読化、DB、日時は[アーキテクチャ](docs/development/architecture.md)、ライブラリの仕様は対象版の公式資料で確認する。

## 作業ツリーの分離

稼働中の環境と公開ポートやDBの保存先が衝突するため、主作業ツリーの`.env`をworktreeへ複製しない。
開発環境を操作する`docker compose`と`make`（`make start`、`make deploy`、`make migrate`など）は主作業ツリーで実行する。
`make test-db`、`make test-backup`、`make test-e2e`、`verify`、`make update`は開発環境に触れないので、[worktreeで試験と依存更新を動かす](docs/development/development.md#worktreeで試験と依存更新を動かす)の条件を満たす統合前のworktreeで実行する（試験は同節の手順で準備する）。
worktreeでは`pnpm install --frozen-lockfile`後に[開発環境の構築手順](docs/development/development.md#開発環境の構築手順)に沿ってアプリの型を生成し、対象のpyfltrと文書ビルドを実行する。

## 変更範囲の検証とレビュー

手元で影響先を確かめ、全体のlintとテストはプッシュ後のCIで判定する。
単体実行を含め、変更ファイルと参照をたどって特定した利用側のテスト・lintを次のコマンドで指定する。

```bash
uvx --exclude-newer-package pyfltr2=false --from pyfltr2 pyfltr run <path>
```

単体テストは指定したテストと実装の静的依存から選ばれるため、自動選択から漏れる利用側のテストも併記する。
共通設定・共有フィクスチャ・依存バージョン・ロックファイルなどで利用側を列挙しきれない時も、全件の重複実行を省くため特定できた範囲を指定する。
修正後の再実行も重複を省くため失敗したコマンドに限定し、コミット時はフックの`pyfltr fast`を通す。
手元でも全体を確かめたい場合は`make test`を使ってよい。

- バックアップの変更やマイグレーションの追加・変更では、変更を渡す前に`make test-backup`を実行する
- DBアクセスの変更やマイグレーションの追加・変更では、変更を渡す前に`make test-db`を実行し、全マイグレーションの適用も確かめる。
  通常のpyfltrとCIのtestジョブではDBテストが省かれる。
  毎回空の試験用DBを起動し、`node`プロジェクト全体をUTCと本番同様の`TZ=Asia/Tokyo`で実行するので、DBを別に用意しない
- 画面・個別E2E・認証・SSE・共有フィクスチャ・全画面の初期化・Playwright設定の変更では、関連する画面操作を`make test-e2e E2E_GREP="パターン"`で実行する。
  全体E2EはCIの本番環境用の構成の全`e2e-*`ジョブで判定する
- tRPC、入力スキーマ、DB、operations、SSE、再取得対象の変更後は、契約のずれを検出するため実装とは別の担当に`.claude/agents/trpc-zod-contract-reviewer.md`を読ませ、変更ファイルと意図を渡してレビューを依頼する
