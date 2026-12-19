# AGENTS.md: glatasks

タスク管理・タイマー・アラーム・翻訳・カロリーを統合したWeb/PWAアプリ。
SvelteKit、tRPC、Drizzleで構築し、Docker Composeで運用する。

## 共通品質基準

設計・コード・テスト・文書の作成と修正では`agent-basics:writing-standards`を起動し、変更対象に該当するreferencesを読む。
レビューと指摘の採否判断では`agent-basics:review-standards`を起動する。
導入方法は[開発ガイド](docs/development/development.md)を参照する。本書の固有規約も併用する。

## 開発手順

セットアップ、コマンド、依存更新とDB運用は[開発手順](docs/development/development.md)を参照。
全ターゲットは`make help`で確認する。

- 手元の検証は、変更したファイルと参照をたどって特定した利用側のテスト・lintを対象に指定した
  `uvx --exclude-newer-package pyfltr2=false --from pyfltr2 pyfltr run <path>`で行う。
  単体テストは、指定したテストファイルと、指定した実装ファイルの静的な依存関係から特定した利用側だけを実行する。
  自動選択に入らない利用側は、テストファイルを対象に併記する。
  対象を渡さない全体の実行（`make test`、対象なしの`pyfltr run`）は求めず、全体のlintとテストはpush後のCIの結果で判定する
  - 共通設定・共有fixture・依存のバージョン指定とlockファイルなど利用側を列挙しきれない変更でも、全体の実行へ広げない。
    列挙できた範囲だけを実行し、残りはCIの結果で判定する
  - commit時のフック（`pyfltr fast`）は従来どおり動く。手元で全体を確かめたい場合は`make test`を使ってよい
- 単体実行も`pyfltr run <path>`を使い、修正後は失敗したコマンドへ限定して再実行する
- バックアップを変更した場合は`make test-backup`を実行する
- マイグレーションを追加・変更した場合は`make test-db`で全件の適用を確かめる。0018（索引・外部キーの統一と孤児行の除去）に関わる変更では`make test-migrations`も実行する。この試験は0018だけを旧DBと新規DBへ適用・再適用して結果を確かめる
- DBアクセスを変更した場合は`make test-db`を実行する。通常のpyfltrとCIのtest jobはDBテストをスキップし、test-dbはnode project全体をDBへ接続して実行する
- test-dbは実行のたびに作成し直す試験専用のデータベース（`glatasks_test`）へ接続するため、開発用のデータと稼働中のアプリの定期処理に影響しない。node projectはUTCと本番と同じ`TZ=Asia/Tokyo`の両方で実行する
- 画面と個別E2Eの変更は対応するテストを`make test-e2e E2E_GREP="パターン"`で実行する。全体E2EはCIのproduction環境で実行する
- 認証、SSE、共有fixture、全画面の初期化、Playwright設定を変更した場合も、手元では関連を特定できた画面操作のテストを`make test-e2e E2E_GREP="パターン"`で実行し、全体はCIのすべての`e2e-*`ジョブの結果で判定する
- ローカルの`make test-e2e`は開発環境と別のComposeプロジェクトを毎回空の試験用DBで起動するため、稼働中の開発環境を前提にしない。試験に必要なデータは試験自身が用意する
- `make test-db`は稼働中の開発環境のDBを使う。開発環境が停止している場合は`make start`と`make healthcheck`で起動と疎通を確認してから実行する

## アーキテクチャの参照先

責務、通知、認証、難読化、DB、日時の設計は[アーキテクチャ](docs/development/architecture.md)を参照。

## 実装上の不変条件・コーディング規約

### ツールチェイン

整形はPrettierとSvelte・Tailwindのプラグイン、lintはESLintとtypescript-eslint・eslint-plugin-svelteを使う。
`svelte-check`は`pyproject.toml`のcustom-commandsでpyfltrへ統合されている。
SvelteのマークアップとTailwindのクラス順を同じ整形処理で保つため、この組み合わせを維持する。

### 共有スキーマとデータ

- `app/src/lib/schemas.ts`はクライアント、サーバー、Vite変換を経ないPlaywrightから読み込まれる。CJSだけの依存を使うスキーマはserver専用ファイルへ分け、Viteの`ssr.noExternal`も設定する
- CJSの分離例と制約は`app/src/lib/server/schedule-schemas.ts`の冒頭コメントを参照
- ユーザー設定のスキーマを狭める場合やJSON内のキーを変更する場合は、同じマイグレーションで既存設定を移行する。safeParseが失敗すると設定全体が空として扱われるためである
- text系の容量はUTF-8のバイト長でDB列の上限を検証する。Zodの文字数だけで上限を判断しない
- base64による約4/3倍の膨張後もHTTP本文の上限へ収まることを確認する。`MAX_TASK_TEXT_BYTES`と暗号化処理を参照

## サブエージェント・スキル連携

- Svelte、TypeScript、CSS、tRPC、画面状態、Vitestを編集する場合は`sveltekit`を起動し、作業に該当する資料を読む
- 手続きの追加、スキーマの拡張、新しい場所からの呼び出し、表示種別の意味の変更は`add-trpc-procedure`を起動する
- `app/tests/`の編集とE2Eの診断・再実行は`e2etest`を起動する
- 画面操作と証拠取得は[verify](.claude/skills/verify/SKILL.md)を使う
- タイマーの保存状態・並行操作の変更は[timer-state-check](.claude/skills/timer-state-check/SKILL.md)で有界網羅検査を実行する
- tRPC、入力スキーマ、DB、operations、SSE、再取得対象を変更した後は、変更ファイルと意図を渡して`trpc-zod-contract-reviewer`へレビューを依頼する

## 注意点

ライブラリの仕様は対象バージョンの公式資料で確認する。
ブラウザー内蔵AIはPlaywrightのChromiumに存在しないため、E2Eでは`page.addInitScript`でスタブする。
DBスキーマ生成が列の追加と改名を問う場合は対話端末を割り当てて応答し、生成SQLを検収する。

Docker ComposeとDockerを使う`make`は主作業ツリーで実行する。
worktreeは`.env`を持たず、複製すると公開ポートとDBの保存先が稼働中の環境と衝突するためである。
例外として`make test-e2e`とverifyは、[worktreeで画面操作テストを動かす](docs/development/development.md#worktreeで画面操作テストを動かす)の条件を満たすworktreeで、統合前に実行してよい。
worktreeでは`pnpm install --frozen-lockfile`後にアプリの型を生成し、対象のpyfltrと文書ビルドを実行する。
型生成の方法とtsconfigの構成は[開発環境の構築手順](docs/development/development.md#開発環境の構築手順)を参照。
バックアップテストは主作業ツリーへ統合してから実行する。
