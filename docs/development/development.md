# 開発手順

## エージェントの共通品質基準

Claude Codeでは`claude plugin marketplace add ak110/dotfiles`の後に
`claude plugin install agent-basics@ak110-dotfiles`で共通品質スキルを導入する。
Codexでは`codex plugin marketplace add ak110/dotfiles`を実行し、`/plugins`から
`agent-basics@ak110-dotfiles`をインストールする。
リポジトリの`.claude/settings.json`と`.codex/config.toml`は導入済みプラグインを有効化する共有設定である。
Codexでは信頼したプロジェクトの設定が読み込まれる。
AGENTS.mdが指定するスキルのうち、作業に当たるものを読む。
個人用のagent-toolkitは任意で利用できる。
導入仕様は[Claude Code](https://code.claude.com/docs/en/discover-plugins)と
[Codex](https://developers.openai.com/plugins/build/plugins)の公式資料を参照する。

## 開発環境の構築手順

### 必要環境

- LinuxまたはmacOS
- Docker / Docker Compose
- uv
- mise
- Node.js 22.17以上

### セットアップ手順

すべての`make`コマンドはプロジェクトルートから実行する。

1. 本リポジトリをクローン
2. `.env-example`を`.env`にコピーして環境変数を設定

   ```bash
   cp .env-example .env
   ```

   `COMPOSE_PROFILE`・`DATA_DIR`・`UID`・`GID`を環境に合わせて編集する。
   `COMPOSE_PROFILE=development`ならMakeが開発用の`DB_CREDENTIAL`を補う。
   開発でComposeを直接使う場合は、`.env`で`DB_CREDENTIAL`を指定し、pnpmの保存先を準備する。
   ホストでpnpmを使う場合は`export GLATASKS_PNPM_STORE="$(dirname "$(pnpm store path)")"`で保存先を指定する。
   初回は`mkdir -p "${GLATASKS_PNPM_STORE:-$HOME/.local/share/pnpm/store}"`で作成する。
   コピーしたままの`production`や`staging`を使う場合は、起動前に
   [デプロイガイドの手順](../guide/getting-started.md#デプロイ)で、新規か既存かに応じた値を設定する

3. 開発ツールを導入し、miseで管理するprekでGitフックを登録

   ```bash
   mise install
   make setup
   ```

4. [デプロイガイドの証明書の準備](../guide/getting-started.md#証明書の準備)に従い、`web/ssl/server.crt`と`web/ssl/server.key`を用意する。
   Composeを直接使う場合もこの手順が必要になる。
   どちらも起動後はそのまま残す

5. 起動

   ```bash
   make deploy
   ```

   手順2でComposeを直接使う準備をした開発環境では、`docker compose --profile development up -d`でも起動できる

### ワークスペースと型生成

`atk lane create`で`--commands-file`を省くと、統合先の基点にある`scripts/lane-commands.json`を使う。
起動ホストにNode.jsとCorepackを用意すると、専用worktreeで依存の導入と型生成が行われる。
回収時にはGitの無視対象も作業ツリーごと消えるため、必要なファイルは先に退避する。
1本だけ回収する時は`atk lane delete --lane <レーン識別子>`で対象を指定する。
`--lane`を省くと全登録が回収の対象になる。

レーン以外の新しいworktreeでは `pnpm install --frozen-lockfile` で依存を導入し、
`pnpm --dir app exec svelte-kit sync` で型を生成する。
ルートの`pnpm run check`と`pnpm run test:unit`はアプリで`svelte-kit sync`を実行してから検証する。
`pyfltr run <path>`でアプリの検証に該当するファイルを指定すると、`app-verify`が`svelte-kit sync`を一度呼び、`svelte-check`でアプリ全体の型を確認する。
単体テストは、明示したテストファイルと、指定した実装ファイルを静的に参照するテストが選ばれたときだけ並行して実行する。
たとえば`app/vitest.config.ts`だけを指定すると型の確認だけになり、Markdownだけを指定すると`app-verify`は起動しない。
共有設定・テストの共通初期化・依存の変更など、自動選択に入らない利用側のテストを実行するには、テストファイルを併記する。
対象なしの`pyfltr run`とCIでは全体を検証する。
Vitestの起動時にはNode.jsのコンパイル結果を再利用する。
V8でカバレッジを測るときは`NODE_DISABLE_COMPILE_CACHE=1`を指定する。
静的インポート、動的インポート、モック指定は拡張子を含む`#lib`参照を使う。

## 開発コマンド

| コマンド | 内容 |
| --- | --- |
| `make format` | 整形 + 軽量lint + 自動修正 |
| `make test` | 全チェック実行（手元で全体を確かめる場合に使う。通常の検証は変更箇所を対象にした`pyfltr run <path>`と関連するテストで行い、全体はCIで判定する） |
| `make test-e2e` | e2eテスト（Playwright）単独実行 |
| `make update` | 依存更新 |

e2eテスト（`make test-e2e`）は開発環境とは別のComposeプロジェクト（`<作業ツリーのディレクトリ名>-e2e`。主作業ツリーでは`glatasks-e2e`）を空の試験用DBと空のデータ置き場で起動して実行する。
開発用DB・添付ファイル・鍵と公開ポートを使わないため、開発中のデータは残り、稼働中の開発環境も不要である。
試験は毎回空のDBから始まるため、必要なリスト・設定などのデータは試験自身が用意する。
重い検証が並んでホストのCPUが足りなくなるのを防ぐため、pyfltrとホスト全体で共有する実行枠（同時に2つまで）が空くのを待ってからコンテナーを起動し、資源の回収が終わると枠を空ける。
成功・失敗とも終了時に試験用の資源を回収し、途中で止まった前回の資源も次回の開始時に回収する。
CI（`CI=true`）では実行枠を取らず、新しいデータ置き場で起動済みの本番用の構成へそのまま接続する。
`make test-db`も同じ隔離の仕組みを使い、空の試験用DBだけを`<作業ツリーのディレクトリ名>-test-db`で起動する。
どちらも、同じプロジェクト名のコンテナーを別の作業ツリーが使っている場合は、`docker compose`を呼ぶ前に原因と直し方を示して止まる。
`make test-e2e`は、自己署名証明書（`web/ssl/server.crt`と`server.key`）が無い場合も同じように止まる。

### worktreeで試験と依存更新を動かす

統合前の変更は、次の条件を満たすworktreeで`make test-db`、`make test-backup`、`make test-e2e`、verifyスキル（`.claude/skills/verify/`）を実行して確かめ、依存は`make update`で更新する。
試験用のコンテナー、DB（tmpfs）、データ置き場、直列化のロックは作業ツリーか実行ごとに分かれ、ポートも公開しないため、稼働中の開発環境や別のworktreeの試験と衝突しない。

- 作業ツリーのディレクトリ名が、同じホストの他の作業ツリー（主作業ツリーの`glatasks`を含む）と重ならない。
  同名だとComposeのプロジェクト名が同じになり、開始時の`down --volumes`が互いの試験用の資源を消す。
  `atk lane create`の既定の作成先（`.claude/worktrees/process-wi-<番号>`）は満たす
- Dockerが作業ツリーのパスを読める（`/tmp`配下のworktreeではバインドマウントが権限エラーになった事例がある）
- 公開ポートとDBの保存先が稼働中の環境と衝突するため、`make start`や`make deploy`など開発環境を操作するコマンドは主作業ツリーで実行する

試験の準備として、worktreeの最上位で最小の`.env`を作る（`make update`は`.env`なしで動く）。
主作業ツリーの`.env`は`DATA_DIR`などの稼働環境の値を含むため複製しない（`DATA_DIR`と`DB_CREDENTIAL`は試験が専用の値を使う）。

```bash
printf 'COMPOSE_PROFILE=development\nUID=%s\nGID=%s\n' "$(id -u)" "$(id -g)" > .env
make test-db
make test-backup
```

`make test-e2e`とverifyスキルでは、使い捨ての自己署名証明書もCIと同じ手順で作る。

```bash
cp web/openssl.cnf-example web/openssl.cnf
bash web/keygen.sh
make test-e2e E2E_GREP="<試験名の一部>"
```

確かめ終わったら、試験用のworktreeで作った使い捨てのファイルだけを消す。
いずれもgitignore済みで統合の差分には含まれないが、残すと次の担当が手順外の状態を前提にする。
試験の起動で作られる`node_modules`と`app/.svelte-kit`はworktreeの通常の準備でも作るため、残してよい。

```bash
rm -rf .env web/openssl.cnf web/ssl
```

### 稼働中の開発環境を更新する

旧アプリが使う列を削除する場合は、主作業ツリーに変更を取り込む前に、書き込みを止めてDBを退避する。

1. `docker compose --profile development stop web app migrate-dev`でDBだけを残し、`make backup`でDBを退避する
2. バックアップの成功を確認し、`make stop`で開発環境を停止する
3. 変更を取り込み、`make start`で起動する。`migrate-dev`がDBの移行を終えると、appが起動する
4. `make healthcheck`で疎通を確認する

それ以外の場合は、主作業ツリーに変更を取り込んでから次の順で更新する。

1. 新しいDBマイグレーションを含む場合は、`make migrate`が成功してから先へ進む（[DBマイグレーション運用](#dbマイグレーション運用)）
2. コードや依存を読み直す必要がある場合は、`make restart-app`でアプリを再起動する
3. `make healthcheck`で更新後の疎通を確認する

取り込んだ変更が依存の更新だけなら、手順2と3を実行する。
初回は[セットアップ手順](#セットアップ手順)、本番は[起動時の自動適用](#自動適用)を参照。

### 画面操作の速度を遅延条件で比べる

複数のバージョンで保存の待ち時間などを遅延条件の下で比べる時は、Playwrightの`page.route`で要求を止め、一定時間後に送る方法を使わない。
傍受した要求の送出（Resource Timingの`fetchStart`から`requestStart`）がブラウザー側の描画の後へずれるため、描画の重いバージョンだけ応答の計測値が長くなる。
実際に、200msの遅延で品目の追加を比べた時、傍受では2つのバージョンの応答の中央値が216.5msと231.0msに分かれたが、通信路の遅延では211.5msと212.5msだった。
応答の書き換えや失敗の再現など、速度を比べない用途での`page.route`の利用は妨げない。

遅延は要求を傍受せずに通信路で与える。
隔離E2E構成では、Playwrightのコンテナーのネットワーク名前空間で`tc`の`netem`を使い、webコンテナー宛ての送信だけに遅延を加える。

1. 比較するバージョンごとに作業ツリーを用意し、そのバージョンの本番イメージを`docker build -t glatasks-measure:<バージョン> -f Dockerfile .`で作る
2. 試験コードは全ての比較対象で同じ作業ツリーを使う。その`.env`に`COMPOSE_PROFILE=production`、
   `DB_CREDENTIAL=glatasks-measure`（試験専用）、`GLATASKS_IMAGE=glatasks-measure:<バージョン>`を設定する。
   `make test-e2e COMPOSE_EXTRA_PROFILES=ci E2E_GREP=<計測の試験>`で起動する。
   `GLATASKS_IMAGE`を省くと`latest`で動くため、次の例の1行目でappのコンテナーが、指定したバージョンのイメージで動いていることを確かめる
3. `make test-e2e`と並行して、Playwrightのコンテナー（`<ディレクトリ名>-e2e-playwright-run-…`）とwebのコンテナー（`<ディレクトリ名>-e2e-web-1`）が現れるのを`docker ps`で待つ
4. webのコンテナーのIPを、次の例の2行目の`docker inspect`で得る
5. 起動の前に計測用の作業ツリーの`.cache/netem-ready`を消しておく。`tc`を含むイメージ（`mariadb:lts`など）の補助コンテナーを、`NET_ADMIN`の権限を付けてPlaywrightのコンテナーのネットワーク名前空間で起動し、web宛ての送信だけに遅延を設定する。全ての`tc`が成功した時だけ`.cache/netem-ready`を作る
6. 計測の試験は、計測を始める前に`.cache/netem-ready`ができるまで待つ（作業ツリーはPlaywrightのコンテナーへ同じパスでマウントされる）。上限の120秒を過ぎたら失敗にする。できた後に`/healthcheck`への要求を1回送り、所要が遅延の値より短ければ遅延が設定されていないとして失敗にする。データ、操作の反復回数、除外する暖機の回数はバージョン間でそろえる

```bash
docker inspect -f '{{.Config.Image}}' <ディレクトリ名>-e2e-app-1
docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' <webのコンテナー>
docker run --rm --net "container:<Playwrightのコンテナー>" --cap-add NET_ADMIN --entrypoint sh mariadb:lts -c "
  tc qdisc add dev eth0 root handle 1: prio &&
  tc qdisc add dev eth0 parent 1:3 handle 30: netem delay 200ms &&
  tc filter add dev eth0 protocol ip parent 1:0 prio 3 u32 match ip dst <webのIP>/32 flowid 1:3" &&
  touch .cache/netem-ready
```

比べる指標は、利用者が待つ時間（クリックから次の操作を受け付けるまで）と、保存の完了（クリックから応答の`responseEnd`まで）に分ける。
どの区間で差が出たかを調べる時は、対象の要求のResource Timingの各時刻を記録する。

### 依存更新後の追随作業

`make update`は`pnpm update --latest`により`package.json`の指定範囲を超えて更新する。
稼働中の開発サーバーは更新前のモジュールを保持したまま動き続ける。
主作業ツリーの依存を入れ替えた後は、[稼働中の開発環境を更新する](#稼働中の開発環境を更新する)の手順で`app`を再起動する。
実行後は次の3点を確認する。

#### TypeScriptのバージョン

TypeScriptのバージョンを6系に留める。
`typescript-eslint`がTypeScript 7を未サポートであり、
`svelte-check`もTypeScript 7では6系との併存インストールと専用フラグを要求するためである。
`pnpm-workspace.yaml`の`update.ignoreDeps`に`typescript`を指定し、`make update`の一括更新の対象から外している。
上流の対応待ちでバージョンを据え置く依存は、手順書だけで管理せず、同じ設定で一括更新の対象から外す。

この指定が適用されずに7系へ上がった場合は、ルートを`pnpm add -D -w 'typescript@^6.0.3'`、appを`pnpm --dir app add -D 'typescript@^6.0.3'`で戻す。
ルートへの追加は`-w`を付けないとpnpmが`ERR_PNPM_ADDING_TO_ROOT`で拒否する。
両ツールがTypeScript 7へ対応した時点で本運用を解除し、TypeScript 7へ移行するときに`update.ignoreDeps`から`typescript`を取り除く。
公開版で次の2点が両方成り立つかで対応状況を判定する。
上流のIssueの終了や、版確認のスクリプトが例外を送出しないことだけでは対応済みと判定しない。

- `typescript-eslint`: `npm view @typescript-eslint/typescript-estree@latest peerDependencies`の`typescript`がTypeScript 7系を受け入れること。他のパッケージのpeerだけでは判定しない
- `svelte-check`: 公開版のREADMEと隔離した環境での実行で、TypeScript 7だけを入れ、TypeScript 6を併存させず、専用のフラグも指定せずに動くこと

#### Playwrightのイメージのタグ

`make update`は更新後の`app/package.json`の`@playwright/test`のバージョンに合わせて、
`compose.yaml`の`playwright`サービスが指す`mcr.microsoft.com/playwright`のタグを自動で更新する。
`@playwright/test`を個別に更新した場合は、このタグも同じバージョンへ揃える。
イメージ同梱のブラウザバイナリはパッケージのバージョンごとに配置が変わるため、
一致しないと`make test-e2e`がブラウザ起動時に失敗する。

#### pnpmの警告

`pnpm`の警告を確認する。
`make update`は終了コード0で終わる場合も、非推奨の推移依存とpeer dependencyの不整合を警告として報告する。
終了コードだけでは、警告を伴わない更新が成立したかを判定できない。

非推奨の推移依存は`pnpm why <パッケージ名>`で、その依存を引き込む直接依存を特定する。
特定した直接依存について、更新、据え置き、上流の対応待ちのいずれとするかを判定して記録する。
peer dependencyの不整合は`pnpm peers check`で内容を確定する。
このコマンドは不整合が残る間、終了コード1を返す。

依存更新の完了条件は、警告が0件であること、または各警告へ根拠のある処置が対応していることとする。

## サプライチェーン攻撃対策

npm / PyPIレジストリへの悪意あるパッケージ公開に対し、次の方針を採用する。

- npmパッケージ: `pnpm-workspace.yaml`の`minimumReleaseAge: 1440`で公開から1日未満のインストールを禁止する
- PyPIパッケージ: `pyproject.toml`の`[tool.uv]`節`exclude-newer = "1 day"`で公開から1日未満のインストールを禁止する
- `pnpm install`は`--frozen-lockfile`を明示してロックファイル乖離時の再解決を禁止する
- GitHub Actionsの`uses:`はコミットSHAとバージョンコメントで固定する（`.github/workflows/`配下全ファイル）

依存の一括更新は`make update`を使う。

`master` 宛てのPRでは、追加・更新される依存の既知の脆弱性をGitHub ActionsのDependency Reviewで確認する。
GitHubはマージ競合がある間は起動しない。競合を解消してから結果を確認する。
このチェックはマージ条件には加えない。導入後に公表される脆弱性は既存の定期監査で確認する。

推移的依存（依存先が使う別のパッケージ）の脆弱性は、Dependabotアラートと`.github/workflows/audit.yaml`の定期監査で検知する。
依存元の要求範囲に修正済みバージョンがあれば、`pnpm update -r <パッケージ名>`で`pnpm-lock.yaml`だけを更新する。
修正済みバージョンが範囲外にしかない場合は、`pnpm-workspace.yaml`の`overrides`で要求範囲を上書きし、撤去できる条件をコメントに書く。
上書きしたら、`pnpm install --lockfile-only`で設定を`pnpm-lock.yaml`に反映する。
どちらの場合も`pnpm audit`で結果を確認する。

GitHubリポジトリ設定のDependabot security updates（自動修正PRの作成）は無効にしている。
Dependabotのアップデーターが本リポジトリのpnpmロックファイル環境では推移的依存を
安全なバージョンへ引き上げられず、自動修正の試行が繰り返し`security_update_not_possible`で
失敗していたためである。

## ドキュメントサイト運用

```bash
make docs
```

静的サイトをビルドし、Markdown本文の内部リンクを確認する。
Dockerを使わずにビルドする場合は`pnpm --dir docs build`を実行する。
公開する前に`docs.yaml`が、ビルドした全HTMLのリンク先をlycheeで確認する。
トップページの紹介やナビゲーションも対象に含め、内部リンク、見出しへのリンク、外部URLの確認に成功した場合だけGitHub Pagesへ公開する。
プレビューには`make docs-dev`を使い、`http://localhost:5173/GLATasks/`を開く。

## Docker構成

サービス構成・環境変数は`compose.yaml` / `.env`を参照。
DBの接続資格情報はComposeとMakeの設定を使い、各テストとスクリプトで再定義しない。

## 配備設定

### パスキーの配備設定

サーバーの`.env`へ`WEBAUTHN_RP_ID`と`WEBAUTHN_ORIGINS`を設定してアプリを作り直す。
`WEBAUTHN_RP_ID`は利用者がアクセスするホスト名（ポート・スキームなし）、`WEBAUTHN_ORIGINS`は許可するHTTPSのオリジンのカンマ区切り（末尾のスラッシュなし）とする。
例えば`https://tasks.example.com`で公開する場合は次の値を使う。

```dotenv
WEBAUTHN_RP_ID=tasks.example.com
WEBAUTHN_ORIGINS=https://tasks.example.com
```

本番の実際のホスト名とオリジンは配備する人が指定する。
受信HostからRP IDや許可するオリジンを決定しない。
未設定の場合はパスキーを開始せず、パスワード認証は使い続けられる。
登録後にRP IDを変更すると旧パスキーで認証できなくなるため、変更前にパスワードか復旧コードを確保する。
開発構成の既定値は`localhost`と`https://localhost:38180`、隔離E2EとCIは`web`と`https://web`である。
設定変更後は`make start`で環境変数を反映する（Makeが`COMPOSE_PROFILES`を渡し、設定が変わったサービスだけを作り直す）。

### 共有取り込みの翻訳設定

X投稿の共有取り込みで本文を日本語へ訳すには、サーバーの`.env`へDeepL APIのキーを設定してアプリを作り直す。
キーは[DeepL API](https://www.deepl.com/pro-api)のアカウントの「APIキー」から取得する（DeepL API Freeのキーは末尾が`:fx`）。

```dotenv
DEEPL_API_KEY=<DeepL APIのキー>
```

末尾が`:fx`のキーはDeepL API Freeの、それ以外は有料版のエンドポイントへ送る。
X投稿の取得はX公式のoEmbedとFxTwitter APIを同時に呼び、取得した本文が日本語でなければもう一方の結果を待たずにDeepL APIへ送るため、FxTwitter APIに日本語訳がある投稿でもDeepL APIの利用文字数を使うことがある。
1回の共有でDeepL APIへ送るのは最大1回とし、本文が日本語の場合とFxTwitter APIが先に日本語訳を返した場合はDeepL APIを呼ばない。
日本語以外の投稿でキーが未設定の場合とDeepL APIが失敗した場合は、FxTwitter APIが日本語訳を返せばその訳を使い、訳が無ければ原文のまま取り込む。
設定変更後は`make start`で環境変数を反映する（Makeが`COMPOSE_PROFILES`を渡し、設定が変わったサービスだけを作り直す）。

## DBマイグレーション運用

### 自動適用

`make deploy`（`docker compose up`）の起動時にマイグレーションが自動適用される。
稼働中のappが移行後のDBでも動く場合は、`make migrate`で即座にマイグレーションを反映できる。
開発環境で旧アプリが使う列を削除する場合は、移行前に[開発環境の更新](#稼働中の開発環境を更新する)の手順で書き込みを止めてDBを退避する。
本番とステージングでは、`make deploy`と`make start`が書き込みを止めて[退避](#バックアップ)してから移行する。
Composeのmigrate、migrate-devとMakeは同じマイグレーションスクリプトを使う。
そのスクリプトは本番イメージへも含める。

中核5テーブルの外部キーと削除順は[DB設計方針](./architecture.md#db-設計方針)に従う。

### マイグレーションファイルの追加

新規スキーマ変更は必ず`pnpm run db:generate`経由で生成する。
`drizzle/migrations/meta/_journal.json`の`when`値（UNIXミリ秒）は直前エントリより大きくなければならない。
別ブランチで生成したマイグレーションのマージで順序が逆転する場合は、新しい側の`when`を再生成してからコミットする。

既存行の値の読み替え・初期値の設定が必要な場合は、生成されたマイグレーションファイルへ値変換のSQLを書き足す。
`pnpm run db:generate`はスキーマ定義の差分からDDLのみを生成し、既存行の値をどう埋めるかを表現できないためである。
先例として`0003_sort_order_and_status.sql`（既存カラムの廃止に伴う値の読み替え）・`0004_add_timer_expired.sql`（新設カラムへの初期値の設定）が手書きの変換SQLを含む。

### 履歴整合のリカバリー

DDLの一部だけが反映された場合は、履歴を追加せず、[リストア](#リストア)で移行前のDBとアプリへ戻す。
例えば0019で`auth_challenge`だけを作成した時や、0023で`client_operation`を作成して外部キーを追加する前に停止した時が該当する。
同じ移行の再実行は作成済みの表で止まり、履歴だけを追加すると未適用の変更が残る。

変更がすべて反映されて履歴だけが欠けた場合は、`make sql`から`__drizzle_migrations`テーブルと実DB状態を整合させる。
整合手順を実行する前に必ず`make backup`を取得する。

典型例として、`make start`時に`migrate-dev`が終了コード1で失敗し
`ALTER TABLE ... ADD ... Duplicate column name`が出る場合がある。
`drizzle-kit push`でスキーマを先行適用すると実スキーマは最新だが
`__drizzle_migrations`に先行適用したマイグレーションが記録されず、再適用で重複エラーになる。
実スキーマに先行適用したマイグレーションの変更が反映済みであることを確認したうえで、
`__drizzle_migrations`へ記録行を1行挿入して整合させる。
`hash`には先行適用したマイグレーションSQLファイル全文のsha256を、`created_at`には
`drizzle/migrations/meta/_journal.json`にある同じマイグレーションのエントリの`when`値を設定する。

## CI/CD

masterへのプッシュおよびPR時に`ci.yaml`が自動実行される（`.github/workflows/ci.yaml`参照）。
masterへのプッシュで`docs/`配下に変更があれば`docs.yaml`ワークフローが[ドキュメントサイト運用](#ドキュメントサイト運用)の確認を経てGitHub Pagesへデプロイする。
`release.yaml`は起動時の`master`のコミットにリリースタグを付け、そのタグをrefに指定して`deploy.yaml`を起動する。
`integration`ジョブは本番用の構成で疎通・バックアップ復元・新規DBへの全マイグレーションの適用とDBを使う処理を検証する。
`e2e-*`ジョブは各自の本番用の構成でPlaywrightのシャードを1つずつ実行し、全ジョブでE2E全件を網羅する。
CIでは失敗したケースを2回まで再試行して証拠を集め、再試行で通ったケースがあってもジョブを失敗にする（`failOnFlakyTests`）。再試行で通ったケースは原因を直す対象である。
どのケースが再試行で通ったかは、各`e2e-*`ジョブの要約で確かめる。
依存の脆弱性監査は`audit.yaml`が毎日06:00 UTC（JST 15:00）に定期実行し、
検出結果をGitHub Code Scanningへアップロードする（`.github/workflows/audit.yaml`参照）。

### 配備イメージの来歴を検証する

`deploy.yaml`はGHCRにプッシュしたイメージのダイジェストにビルド来歴の証明を付けてから、そのダイジェストでアプリとマイグレーションを起動する。
配備後は対象のappコンテナー内で`/healthcheck`が直接正常応答を返したことと、同じコンテナーの稼働状態とイメージIDを確かめる。
開発環境だけはホストの3000番ポートでも確認できる。
リリース経由の配備では、成功した後にだけ対応するRelease本文へダイジェストと検証コマンドを追記する。
単独で起動し、`update_release`を指定しない場合は、実行のジョブ要約でプッシュ済みのダイジェストと検証コマンドを確認できる。

リリース経由でも単独起動でも、プッシュが成功してダイジェストが正しい場合に限り、来歴発行に失敗すると同じ実行内で5秒待って一度だけ発行し直す。
再試行で使うのは最初にプッシュしたダイジェストと起動時のソースSHAであり、イメージはビルドし直さない。

[Deployの実行一覧](https://github.com/ak110/GLATasks/actions/workflows/deploy.yaml)で、対象のタグまたはコミットから起動した今回の実行を開く。
`build-and-push`ジョブの`Record verification command`が成功していれば、来歴は発行済みである。
成功していなければ、イメージのプッシュ、ダイジェストの検証、来歴発行の順にログで停止箇所を確認する。
発行の成功を確認できなければ`deploy`に進まない。

Releaseの作成に成功しても、今回の配備が成功したとは限らない。
今回の配備結果はDeploy実行の`deploy`ジョブで確認する。
Release本文に「最後に成功した配備の検証」があっても、それだけでは今回の配備結果は分からない。
今回の結果がRelease本文に反映されたかは、同じ実行の`record-release-deployment`ジョブの成功で確認する。

GitHub CLIで`gh auth login`を実行するか`GH_TOKEN`を設定してから、`IMAGE_DIGEST`に`sha256:`で始まるダイジェストを指定して検証する。
リリース経由ではタグのコミットを`SOURCE_COMMIT`に指定する。単独起動では`deploy.yaml`を起動したrefの実行時のコミットを指定する。

```bash
gh attestation verify "oci://ghcr.io/ak110/glatasks@${IMAGE_DIGEST}" \
  --repo ak110/GLATasks \
  --signer-workflow ak110/GLATasks/.github/workflows/deploy.yaml \
  --source-digest "${SOURCE_COMMIT}"
```

これまでに作成された証明は[証明一覧](https://github.com/ak110/GLATasks/attestations)で確認できる。

## バックアップとリストア

### バックアップ

```bash
make backup
```

バックアップ先: `${DATA_DIR}/backups/YYYYMMDD_HHMMSS/`。
DBダンプと、存在する`.encrypt_key`・`.secret_key`・`.mcp_clients.json`を同じ世代へ保存する。
MCP登録ファイルが無い場合も成功する。存在するファイルの保存に失敗した場合は、未完成の世代を残さずエラー終了する。
何も指定しなければ直近5世代を保持する（`BACKUP_KEEP`で変更可能）。
保持数が正で直近の世代にSQLが1件もなければ、最後の空でないSQLを含む世代も残す。
同じ保存先へのバックアップは順番に実行し、同じ秒の世代があれば後の保存はエラーになる。
DBコンテナが停止中の場合はエラー終了する。初回デプロイなどDBがない状態では`SKIP_DB_DUMP=1`でスキップできるが、その世代にはSQLが入らない。
`BACKUP_DB_CONTAINER`で別のDBコンテナーを指定できる。この場合は、実行環境に用意した`DB_APP_USER`と`DB_APP_PASSWORD`を優先する。実行環境に指定がなければコンテナーの設定を使う。コマンド引数には値を渡さない。

本番とステージングで既存のDBに未適用の移行がある時は、`make deploy`と`make start`が移行の前に次を行う。

1. `web`と`app`と`migrate`の書き込みを止める。
2. `make backup`で退避し、直前まで動いていた構成の控えを同じ世代の`pre-migration/`に入れる。
   退避に失敗した時は移行に進まず、元のバージョンで動かし直してエラー終了する。
3. 移行して起動し、`make healthcheck`で疎通を確認する。

この間、`make update-images`（自動更新）は終わるまで待つ。
この世代は、次の移行が成功するまで`BACKUP_KEEP`の整理で消えない。
失敗した回の世代も、次の移行が成功するまで残る。

`pre-migration/`には次を入れる。`.env`と秘密鍵を含むので、配備先の外へ出さない。

- `app-state`: 退避を始めた時に`app`が動いていれば`running`、止まっていれば`stopped`
- `commit`: 動いていた構成のコミット。特定できなければ「不明」と書く
- `images`: `app`、`web`、`db`のイメージの参照、ID、ダイジェスト付きの参照
- `migrations.tsv`: 移行前の移行履歴（`id`、`hash`、`created_at`）
- Composeの設定（`compose*.yaml`）、`.env`、`ssl/`（`web/ssl`の写し）

### リストア

ステージングでは、この節の例の`production`を`staging`に替える。

移行前へ戻す場合は、再配備と自動更新を止め、移行前の世代を選ぶ。
失敗した移行の世代には、`.keep-unfinished`が付く（成功すると`.keep`に替わる）。
`.keep-unfinished`の付いた世代だけを見て、`pre-migration/app-state`が`running`のもののうち最も新しいものを使う。
`running`のものがなければ（`make stop`の後に更新した時など）、最も古いものを使う。
`stopped`の世代は、失敗した移行が途中まで反映されたDBのことがある。
成功した移行の前へ戻す場合は、`.keep`の付いた世代から同じように選ぶ。
その`pre-migration/`の`commit`のコミットと、`.env`、`ssl/`（`web/ssl`に置く）を復旧先に用意する。
`latest`は失敗した移行を含む可能性があるので、シェルの`GLATASKS_IMAGE`を解除し、`.env`の`GLATASKS_IMAGE`に`images`の`app`のダイジェスト付き参照を指定する。
DBを入れ替える前に`docker compose --profile production config`のappとmigrateそれぞれの`image`がこの参照と一致することを確認する（出力に資格情報を含むので保存・共有しない）。
次の例のダイジェスト付き参照を退避時の値に替え、取得したイメージのIDが`images`の記録と一致することを確かめる。
構成やイメージを特定できない場合はDBを入れ替えない。

```bash
docker compose --profile production pull app migrate
docker image inspect --format '{{.Id}}' ダイジェスト付き参照
```

復旧先のリポジトリルートで、`.env`と`web/ssl`を用意する。これらは、移行前の世代以外には含まれない。
`.env`の`DATA_DIR`を復旧先の絶対パスへ設定し、次の例の`DATA_DIR`にも同じ値を指定する。
`COMPOSE_PROFILES`には`.env`の`COMPOSE_PROFILE`と同じ値を指定する。
開発環境では次の例の`migrate`を`migrate-dev`に替える。
元の場所へ戻す場合は、対象DBコンテナーの`com.docker.compose.project`ラベルを確認し、そのプロジェクト名を使う。
別の場所へ復元する場合は、未使用の`COMPOSE_PROJECT_NAME`を使う。いずれも復元から検証まで同じ名前を指定する。
別の場所に`web`を起動する場合は、別ホストを使うか、Composeで元のサービスと重ならない公開ポートを使う。
この手順はMakeを介さずComposeを呼ぶため、停止・復旧を始める前に
`.env`に`DB_APP_USER`、`DB_APP_PASSWORD`、`DB_ROOT_PASSWORD`を設定する。隔離した開発環境では従来の使い捨ての`DB_CREDENTIAL`も使える。
初期化済みの復旧先には現在のDBで有効な値を、新規の復旧先には[デプロイ手順](../guide/getting-started.md#デプロイ)で生成した値を使う。
SQLのある完成世代を選ぶ。以下の操作は復旧先の`glatasks`データベースを入れ替えるため、現在のデータを残す場合は先に別の場所へ退避する。

```bash
(
    set -euo pipefail
    export DATA_DIR=/復旧先のデータディレクトリ
    export COMPOSE_PROFILES=production
    export COMPOSE_PROJECT_NAME='確認した復旧先のプロジェクト名'
    BACKUP="$DATA_DIR/backups/YYYYMMDD_HHMMSS"
    test -s "$BACKUP/glatasks.sql" || { echo '復元するSQLダンプがありません' >&2; exit 1; }
    db_container=$(docker compose ps --all --quiet db)
    if test -n "$db_container"; then
        current_dir=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/mysql"}}{{.Source}}{{end}}{{end}}' "$db_container")
        expected_dir=$(realpath -m -- "$DATA_DIR/mariadb")
        test "$current_dir" = "$expected_dir" || { echo '既存DBのデータ保存先が復旧先と一致しません' >&2; exit 1; }
    fi
    docker compose stop web app migrate
    docker compose up -d --wait db
    db_client() {
        docker compose exec -T db bash /usr/local/bin/glatasks-db-client "$1" mariadb glatasks "${@:2}"
    }
    test "$(db_client root --skip-column-names -e 'SELECT DATABASE()')" = glatasks
    test "$(db_client app --skip-column-names -e 'SELECT DATABASE()')" = glatasks
    db_client root -e 'DROP DATABASE glatasks; CREATE DATABASE glatasks CHARACTER SET utf8mb4'
    db_client app < "$BACKUP/glatasks.sql"
    mkdir -p "$DATA_DIR"
    for name in .encrypt_key .secret_key .mcp_clients.json; do
        if test -f "$BACKUP/$name"; then
            cp -p "$BACKUP/$name" "$DATA_DIR/$name"
        else
            rm -f "$DATA_DIR/$name"
        fi
    done
    docker compose up -d --wait web
    make healthcheck
    docker compose port web 443
)
```

鍵とMCP登録情報はDBコンテナではなくアプリの`DATA_DIR`から読み込まれるため、ファイルを戻してからアプリを起動する。
復旧後にブラウザーでタスクと添付ファイルを開いて内容を確認し、登録済みのMCPクライアントを再接続して登録情報を確認する。
別の場所へ復元した場合は、手順の末尾に表示されたポートと復旧先のホスト名で開く。元のサービスには接続しない。
MCP未使用の世代では`.mcp_clients.json`がなく、復旧先に以前の登録ファイルを残さない。

移行前へ戻したら、appとmigrateのイメージID、移行履歴、保存済みのタスクが退避時と同じか確かめる。
移行の失敗原因を解消したら、更新先のイメージ参照と構成に切り替えて`make deploy`で移行をやり直す。
移行履歴と外部キーを含む変更がすべて反映されたことを確認してから、書き込みと自動更新を再開する。

## リリース手順

リリースの認可を受けてから、`releaser`でリリースする。
これは作者の[dotfiles](https://github.com/ak110/dotfiles)が提供するコマンドで、本リポジトリの`make setup`には含まれない。
GitHub CLI（`gh`）をインストールし、`gh auth login`で本リポジトリへ書き込めるアカウントに認証しておく。

`master`に未コミットの変更がないことを確認し、更新種別を1つ選んで実行する。

```bash
releaser patch
```

更新種別は`patch`、`minor`、`major`から選ぶ。
未プッシュのコミットがあれば`releaser`がプッシュし、CIの完了を待ってからリリースのワークフローを起動して結果を監視する。

`releaser`がPATHにない環境では、dotfilesを取得し、本リポジトリのルートで`uv run --project <dotfilesのパス> --frozen --no-dev releaser patch`を実行する。
