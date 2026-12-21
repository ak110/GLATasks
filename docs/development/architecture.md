# アーキテクチャ

コードから直接読めない設計判断と外部の制約だけを記す。
構成とスキーマは`compose.yaml`と`app/src/lib/server/schema.ts`を参照する。

## サーバーと画面の責務

外部nginxを使う構成では、ブラウザーのHTTPSは外部nginxで終端する。
外部nginxはComposeのホストの38180番ポートへHTTPSで接続する。
Composeはそのポートを内部nginxの443番へ割り当て、内部nginxはHTTPでSvelteKitの`app:3000`へ転送する。
外部側の接続先、証明書の条件、設定例は[外部リバースプロキシ設定](../guide/getting-started.md#外部リバースプロキシ設定)を参照する。

`app/src/lib/server/trpc.ts`、MCPのツール、共有フォームは入力と認証を扱い、ドメインのoperationsへ処理を渡す。
operationsはapi層のDB操作、戻り値、更新通知をまとめる。
スケジューラーによる変更もoperationsを通して通知する。
これによりtRPC、MCP、フォーム、定期処理の通知が一致する。
api層はDB操作と所有権の確認を担当する。
複数の書き込みで成立する操作は、同じトランザクション内で実行する。

APIの入力と戻り値はcamelCaseを使う。
DB列名とCSV列名は保存形式として個別に扱う。
値だけで判断できる制約は入力スキーマ（`schemas.ts`）で検証し、所有権、関連行の存在、保存済み値と組み合わせる制約はapi層で検証する。

### 再評価をまたいで保持するサーバー状態

開発サーバーはコード更新のたびに同じNode.jsプロセスでサーバーモジュールを再評価する。
接続や発行済みの値をモジュール変数に置くと、再評価前に始まった接続や要求が旧世代の表に残り、再評価後の処理から到達できなくなる。
周期タイマーも評価のたびに増える。
このため、世代を越えて保持する状態と周期タイマーは`app/src/lib/server/process-state.ts`の共通の所有機構で取得し、業務処理は各モジュールの最新の評価に置く。
新しい常駐状態や周期処理を加える場合も同じ機構で取得する。

## リアルタイム同期（SSE）

mutation完了時にSSEで他タブ・他端末へ通知する。

- エンドポイントは`GET /api/events`（Cookie認証）で、利用者データは含めずイベント種別と送出元のタブIDだけを送る
  （`lists:updated` / `tasks:updated` / `timers:updated` / `schedules:updated` /
  `users:preferences:updated` / `calories:updated` / `reset`）
- クライアントはイベント受信時にTanStack Queryの`invalidateQueries`で該当データを再取得する。
  通知は最新値の取り直しの合図として扱い、通知と通信の回復の取り直しは、データが無く取得中のクエリーを先に取り消してから取り直して最新へそろえる（`query-refetch.ts`）。
  TanStack Queryはデータの無い取得中のクエリーへの取り直しで進行中の取得を再利用し、通知より前の状態が残るためである。
  `query-sync-orderings.dom.test.ts`が通知・重複・再接続・通信回復の並びと、操作の間を含む応答の順を網羅し、表示が古い状態へ戻らず最後に最新へそろうことを確かめる
- タスク一覧は前回の応答の`serverTime`以降に更新されたタスクだけを取り直す。
  `serverTime`は読み取りを始めた時刻から60秒前（秒未満は切り捨て）とする。
  `updated`は確定前のトランザクションの中で記録するため、読み取りの後に確定した更新も次の差分に含める必要があるためである。
  60秒はMariaDBのロック待ちの上限（既定50秒）を覆う。重ねて返したタスクはクライアントがIDで併合する
- `/healthcheck`の判定が到達不能か応答の横取りから健全に戻った時は、全クエリーを取り直し、SSEを接続し直す。
  Androidでアプリへ戻った直後など、表示に戻った時の取り直しが通信エラーで失敗し、SSEの接続も失われていることがあるためである
- 内部nginxは`/api/events`をSvelteKitの`http://app:3000`へ転送し、`proxy_buffering off`でイベントをためずに返す。
  前段で応答をためると配信が遅れるため、外部nginxを使う場合も[利用ガイドの設定例](../guide/getting-started.md#外部リバースプロキシ設定)で応答のバッファリングを無効にする
- ブラウザーのネットワークタイマー減速などで接続がゾンビ化するため、`EventSource`の自動再接続だけに頼らず、受信途絶の監視と強制再接続、ポーリングによる再取得を併用する
- 401（セッションの失効）や502（再起動中）など200以外の応答では`EventSource`が接続を閉じて再接続しないため、クライアントが接続し直す。
  待ち時間を1秒から60秒まで倍にしながら接続し直し、その間は不調と判定してポーリングへ切り替える。
  待たずに接続し直すと、応答が戻るまでタブごとに`/api/events`への要求が続くためである
- adapter-nodeは停止の合図（SIGTERM）で新規の受付を止め、開いている接続が閉じるまで待つ。
  SSEとMCPの接続は終わらないため、本番では合図を受けた時点で閉じ、Dockerの停止猶予の前に停止を終える（`onProcessShutdown`）。
  合図の既定の動作（プロセスの終了）を奪わないよう、合図をadapter-nodeが扱う本番のビルドでだけ登録する
- heartbeatは名前付きイベント（`event: heartbeat`）で送る。
  コメント行形式（`:\n\n`）では`EventSource`がイベントとして通知せず、受信途絶の監視が最終受信時刻を更新できない
- heartbeatのサーバー時刻ではタイマーの時刻オフセットを更新しない。
  SSEは片道通信でRTTを測れず、tRPC応答のRTT/2補正で得た値が片道遅延の分だけ劣化するためである

### 接続の不健全検出

SSEの受信途絶の監視とは独立に、`/healthcheck`への能動的な問い合わせで判定する（`app/src/lib/client/sse/connectivity-check.js`）。

- キャプティブポータルはステータス200で認証用HTMLを返すことがあるため、ステータスに加えて`Content-Type`と本文の`status`値まで確かめる
- `/healthcheck`はリダイレクトに従わずに取得する。認証画面は別オリジンやhttpへリダイレクトすることが多く、従うとCORSや混在コンテンツの拒否で通信エラーになる
- 通信断の間は再読み込みしない。画面の取得に失敗してService Workerのオフライン画面へ移り、表示中の画面を失うためである
  （AndroidのPWAで別アプリや画面オフから戻った直後など）。
  再読み込みと完全な画面遷移はESLint（`eslint.config.js`）で検出し、通信断でも実行してよい理由を抑止コメントに書いた箇所だけを許可する
- Service Workerは`/healthcheck`へのナビゲーションを横取りしない。
  通信が遮断された状態で別ウィンドウや非表示のiframeをオフライン画面へ置き換えると、ブラウザーや認証画面の案内が表示されないためである
- 入力中の内容を退避できずに応答の横取りを検出したら、再読み込みせず認証画面を別ウィンドウで自動で開く。
  ポップアップの阻止を避けるため、`window.open`は利用者の操作直後か、次のクリックの中でだけ呼ぶ。
  判定には数秒かかり、契機の多くはポーリングなど操作を伴わないためである。
  キー入力では開かず、利用者が回復前に閉じた後は自動で開き直さない。
  別ウィンドウを開けない時と回復前に閉じられた時だけ、再読み込みを代わりの手段として示す
- オフライン画面は追加のスクリプトを取得できずキャッシュ対象を増やせないため、判定モジュールをViteの`?raw`でインライン展開する

## 運用監視

`GET /healthcheck`はHTTP応答の生存確認とブラウザーの接続回復に使う。
DB接続と定期処理の状態を監視する場合は`GET /healthcheck/ready`を使い、不健全ならHTTP 503と状態ごとの確認先（`next_action`）を返す。
DBが不健全な場合はDBの稼働状況を、定期処理が不健全な場合はアプリの`[scheduler]`ログを確認する。
定期処理の最終成功・終了時刻とアプリの障害ログは、アプリが動く環境の時差を含む。
`make logs-app`の出力から時間帯と`ERROR operation=schedule id=1 [scheduler]`のような文字列で検索すると、同じ予定の失敗をまとめて調べられる。
カロリー自動記録は`operation=calorie`、周期全体の失敗は`operation=poll`で探す。
例外の本文やスタックは出力しない。
運用監視による障害検知とコンテナーの生存確認を分け、DB障害だけでアプリの再起動を繰り返さない。

## 定期処理スケジューラー

- 発火機構は単一プロセスを前提とし、複数プロセスワーカー間の発火競合は考慮しない
- fill-forwardは1回の走査で30件を上限とし、上限の範囲内で重複発火を許容する。上限を超えた発火予定は生成しない
- `rrule`は`tzid`を指定すると、プロセスの時刻帯の壁時計の時刻をUTCの成分に持つ日時で境界を受け取り結果を返す。
  本番イメージは`TZ=Asia/Tokyo`、開発用のappと試験のコンテナーはUTCで動くため、`make test-db`はnode projectを両方の時刻帯で実行する

## 認証設計

### CSRF 対策

Chrome拡張のポップアップ内iframeでログイン状態を使うため、セッションCookieは`SameSite=None`・`Secure`である。
このCookieは他サイト経由の通信にも付くため、補償として次の不変条件をCookieが届く全ルートに対して持つ。

- Cookie認証の更新要求は同一オリジンからだけ受け付ける。
  `hooks.server.ts`の`handle`が、パスを問わず`Sec-Fetch-Site`が`same-site`・`cross-site`の要求を403にする
- 除外はセッションCookieを読まないルートだけとし、`auth-routes.ts`の`COOKIELESS_MUTATION_PATHS`に置く
- 画面は許可した埋め込み元以外から埋め込めない。
  Chrome拡張が開く画面だけは`frame-ancestors 'self' chrome-extension:`とし、`X-Frame-Options`を付けない

SvelteKitが組み込みで行うOriginヘッダーの判定は、リバースプロキシ経由の利用でブラウザーのOriginとアプリの認識するオリジンが一致しないため無効にしている（`vite.config.ts`の`trustedOrigins: ["*"]`）。
`Sec-Fetch-Site`はブラウザーが自分の見ているオリジン同士で判定するため、プロキシ経由でも同じ画面からの送信は`same-origin`になる。

- `app/tests/csrf-framing.test.ts`はHTTPで`+server.ts`・`+page.server.ts`・`+page.svelte`のルートへアクセスして埋め込みヘッダーを確かめる。
  SSEの`/api/events`は本文が終わらず、クライアントが応答全体を受け取れないため対象外とする。
  HTTPの更新要求を確かめる試験では、これとは別にセッションCookieを読まないルートを区別する。
- `app/src/hooks.server.test.ts`は`+server.ts`と`+page.server.ts`のルートを対象にフックを直接呼び、埋め込みヘッダーを確かめる。
  `+page.svelte`だけのページは含まない。この試験は実機のSSE応答を確かめるものではない。

### ログアウト後の戻る操作

ログアウトした後は、同じブラウザーの「戻る」「進む」でもログイン中の画面の内容を表示しない。
ログイン中の画面の文書の応答には`Cache-Control: no-store`を付ける（既に`Cache-Control`を持つ応答と公開の画面は除く）。
ブラウザーによっては`no-store`でも履歴から文書を復元するため、保存される認証済み文書は表示を隠す。復元時は再読み込みし、サーバーで現在のセッションを確かめる。
通信断でセッションを確かめられない間は古い文書を表示しない。Service Workerの制御下ではオフライン画面を返し、通信が回復したら再取得する。
`app/tests/auth.test.ts`の「ログアウトしてから戻っても、ログイン中の画面の内容を表示しない」は、バックフォワードキャッシュを有効にしたChromiumで「戻る」を確かめる。

### セッションCookie名

未指定時は`__Host-gla-session`とする。
本番（aws.tqzh.tk）はサーバー上の`.env`の`SESSION_COOKIE_NAME`で従来の名前`gla-session`を指定して運用する（端末ごとの再ログインと移行処理を避けるため）。

### MCPのrefresh token

MCPの認可仕様はpublic clientのrefresh tokenの取り替えを求めるため、refresh tokenで更新するたびに新しいrefresh tokenを返す。

- 発行したrefresh tokenは`mcp_refresh_token`表に1件1行で持つ（トークンのSHA-256、系列ID、利用者、期限、使用済みの時刻）。
  更新は未使用の行だけを条件付きで使用済みにし、更新できた要求だけが新しいトークンを受け取る。同じトークンの同時の更新でも成功は高々1回である
- 使用済みのトークンが再び届いたら漏えいとみなし、同じ系列の行をすべて使用済みにする（RFC 9700 4.14.2）。
  応答を受け取れずに再送した正当なクライアントも再認可が必要になる
- 取り替えた新しいトークンの期限は最初の発行から30日のまま延ばさない。30日ごとの再認可の頻度は取り替えの前と同じである
- アクセストークンとrefresh tokenは発行時の`session_generation`を持ち、パスキーの復旧などで利用者の世代を進めると両方とも使えなくなる
- 取り替えの導入前に発行した`jti`の無いrefresh tokenは、期限まで1回だけ受け付けて新しい形式へ取り替える。利用者に再認可を求めないためである。
  世代を持たない導入前のアクセストークンは期限（1時間）まで受け付ける
- `oauth-grant-check`スキルの網羅テストは保存処理をメモリ上の同じ契約の実装へ差し替え、実DBでの排他は`refresh-tokens.test.ts`が確かめる

## 通信の難読化

HTTPSを通信の保護に使い、AES-GCMはtRPCの本文を追加で難読化する。
対象はmutationの要求本文と、`encryptedProcedure`の全手続きの応答である。
クエリーの入力はGETのURLに含まれるため、検索語などは平文となる。
添付ファイルはバイナリをJSONの文字列として渡すため、更新の入力に入れる前にbase64へ変換する。
暗号化するtRPCの更新では、バッチ内の各入力をJSONにしてAES-GCMで暗号化し、その結果をbase64の文字列にする。
外側のHTTP本文は、各入力の暗号化結果を持つJSONのままである。
通常の添付送信ではこれらの変換で本文が元ファイルより大きくなるため、ファイルの上限と本文の上限は別に扱う。
クライアント側の暗号化に失敗した場合は平文の入力で送信し、サーバーもその入力を受け付ける。
アクセス制御はセッションと所有権の確認が担当する。

## tRPCミドルウェア設計

tRPC v11の`next()`は下流の例外を再送出せず`{ok: false, error}`で返すため、ミドルウェアでは`try/catch`ではなく`await next()`の戻り値の`result.ok`で判定する。

## DB 設計方針

- MariaDB（12.3系）は`innodb_snapshot_isolation=ON`で、既定の分離レベルはREPEATABLE READである。
  transactionの最初の読み取りで作られた読み取りビューの後に、別の接続が同じ行を更新してcommitすると、
  その行の削除・更新は`ER_CHECKREAD`（1020）で失敗する。
  読み取りビューの一貫性を要しない読み取り後の削除・更新はREAD COMMITTEDにする
- 日時カラムはTIMESTAMP型でUTC保存し、APIではISO8601文字列で返す
- MariaDBは`ON UPDATE CASCADE`の外部キー列をCHECK制約に使えないため、カロリー記録の品目IDと一時項目名のどちらか一方だけを持つ不変条件は書き込み側で守る
- 親列は`ON DELETE RESTRICT`・`ON UPDATE RESTRICT`の外部キーで関連を保ち、親を削除する処理は子を先に削除する。
  削除対象が無い場合や他のユーザーの行の場合は変更せず成功する

### バイナリ保存と `max_allowed_packet`

drizzle-orm mysql2ドライバーの`db.transaction`は内部でテキストプロトコルを使い、
`Buffer`パラメーターを16進数リテラルへ変換して送るため、実バイト数の約2倍のSQLテキストがサーバーへ送られる。
`db/my.cnf`の`max_allowed_packet`は想定するバイナリサイズの3倍以上に設定する（添付ファイル上限10 MiBに対し現行値は`64M`）。
新しいBLOB系カラムを追加する場合は同基準で再点検する。

## カロリー集計の指標

カロリー画面とMCPの`calories.summary`が返す集計値は、`getCalorieSummary`が対象の記録を読み、`calculateCalorieSummary`が計算する。
集計値を返す新しい処理（画面、MCP、CSVなど）もこの2つと`recordTotalKcal`を使い、記録の数量を直接合計する別の計算を作らない。
記録の数量は一時項目と品目の記録で単位が違い、指標ごとに期間の取り方と判定しない日も違うためである。
次の定義はMCPの`calories.summary`の説明（`app/src/lib/server/mcp/server.ts`）がエージェント向けに要約している。
定義を変える時は、この説明も直す。

関数の所在は、`getCalorieSummary`が`app/src/lib/server/api/calories-summary.ts`、`dayStartOf`が`app/src/lib/calorie-date.ts`、ほかは`app/src/lib/calorie-summary.ts`である。
試験の所在は、`calories.test.ts`が`app/src/lib/server/api/`、`calorie-summary.test.ts`が`app/src/lib/`である。

| 項目 | 定義 | 関数 | 境界を確かめる試験 |
| --- | --- | --- | --- |
| 記録のkcal | 一時項目（`temporary_name`がある記録）は数量がそのままkcal、品目の記録は品目のkcal×数量。数量0は0 kcal | `recordTotalKcal` | `calories.test.ts`「一時項目は品目と掛け算せず、同名の品目を後から作成しても一時項目のまま一覧と集計へ含める」 |
| 集計の対象 | 自分の記録で、摂取日時が集計の開始（`calorieSummaryStart`）から現在時刻までのもの。現在時刻より後の記録は含めない | `getCalorieSummary` | `calories.test.ts`「期間の境界ちょうどの記録を平均へ含める」「現在時刻ちょうどの記録は集計へ含め、直後の記録はペース・平均・今日の残量のいずれにも含めない」 |
| 1日当たりペース | 各記録のkcalに、経過時間に応じた重み`exp(-経過時間/24時間)`を掛けた合計 | `dailyPaceKcal` | `calorie-summary.test.ts`「ペースは経過時間に応じた重みで数え、平均は期間の合計を日数で割る」「摂取した分だけペースが増える」「一定の速さで摂取し続けるとペースが1日当たり摂取量へ収束する」 |
| 7日間・28日間平均 | 現在時刻からN×24時間前（その時刻ちょうどを含む）までの合計をNで割った値。日の区切りは使わない | `averageDailyKcal` | `calorie-summary.test.ts`「7日間平均と28日間平均は期間の内側の記録だけを数える」、`calories.test.ts`「期間の境界ちょうどの記録を平均へ含める」 |
| ペース・平均の表示値と目標比 | `dailyKcal`は上の値を整数kcalへ四捨五入した値。`percentage`は四捨五入する前の値の目標値に対する百分率を、小数1桁へ四捨五入した値 | `calculateCalorieSummary` | `calorie-summary.test.ts`「ペースは経過時間に応じた重みで数え、平均は期間の合計を日数で割る」 |
| 日の区切り | 端末の時差（`tzOffsetMinutes`）での早朝4時。達成状況と今日の残量だけが使う | `dayStartOf` | `calorie-summary.test.ts`「早朝4時の区切りと端末の時差で記録の日を分ける」 |
| 達成状況の各日 | 昨日から28日前までの各日について、その日までの7日間（記録の無い日は0 kcal）の1日当たり平均を整数kcalへ四捨五入した値（`averageKcal`）が目標値以下なら達成、超えれば未達。画面に出す平均と同じ値で判定するため、四捨五入する前に目標値を0.5 kcal未満だけ超える平均は達成になる。7日間が最初の記録の日より前にかかる日は判定しない（`unrated`、平均は`null`） | `calculateAchievement` | `calorie-summary.test.ts`「直近28確定日を古い順に並べ、当日を含めない」「7日平均が目標と等しい日を達成とし、超えた日で連続日数が止まる」「7日間の合計が目標×7+$extraKcal kcalの日は、整数へ四捨五入した平均$averageKcal kcalで判定する」「最初の記録の日より前へかかる窓は判定対象外とする」「記録が無い利用者はすべて判定対象外とする」「記録の無い日を0kcalとして平均へ含める」 |
| 昨日の7日平均・連続日数・先週比 | `latestAverageKcal`は昨日までの7日間の1日当たり平均を整数kcalへ四捨五入した値（判定しない日なら`null`）。連続日数は昨日から遡って達成が続く日数（最大28）。先週比は四捨五入する前の昨日の7日平均から7日前の7日平均を引いて四捨五入した値で、どちらかが判定しない日なら`null` | `calculateAchievement` | `calorie-summary.test.ts`「記録が無い利用者はすべて判定対象外とする」「28確定日すべてが達成なら連続日数は28となる」「先週比は昨日の7日平均から7日前の7日平均を引いた値とする」「7日前の窓が判定対象外なら先週比を算出しない」 |
| 今日の残量 | 目標値と今日の早朝4時以降の摂取量の差（目標値−摂取量）。過去の日の余裕や超過は含めない。記録が1件も無い利用者にも目標値をそのまま返す | `calculateAchievement` | `calorie-summary.test.ts`「今日の残量は朝4時以降の摂取量だけを1日目標から引き、過去の余裕や超過を含めない」 |
| 目標値 | 利用者の設定（`calorieGoalKcal`）。未設定なら1615 kcal（`DEFAULT_CALORIE_GOAL_KCAL`） | `getCalorieSummary` | `calories.test.ts`「期間の境界ちょうどの記録を平均へ含める」 |
