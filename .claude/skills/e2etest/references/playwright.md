# Playwrightの共通処理と更新検知

テスト担当は、共通ヘルパーで接続先とデータをそろえ、開発環境と本番のビルドで同じ更新案内を観測する。

## 共通ヘルパー

試験の前提をそろえるため、`app/tests/helpers/common.ts`から操作に合う関数と定数を選ぶ。

- `BASE_URL`はテスト対象のベースURL（環境変数`BASE_URL`優先、指定が無ければ`https://localhost:38180`）
- `makeContextOptions(overrides?)`は認証状態、接続先、HTTPSと画面サイズの共通オプションを返す
- `uniqueTestName(prefix)`はテスト用の名前を一意にする
- `advanceClockUntilVisible(page, target, stepMs)`は`page.clock.install()`の後に、再送や再確認の間隔を待たずに画面の時計を進め、対象が表示されるまで繰り返す。サーバーの時計で決まる待ち（タイマーの満了、ログインの待ち時間）は進められない
- `requireBoundingBox(locator)`は要素の位置と寸法を取得し、取得できなければ失敗する
- `createListFromPage(page, listName, select = true)`は画面からリストを作成し、必要に応じて選択する
- `openList(page, listName)`はトップ画面を開いて最初のtRPC応答を待ち、指定したリストを選んでタスクの追加フォームが出るまで待つ。時計の停止や通信の横取りは、必要なら呼び出しの前に始める
- `addTask(page, text, { todo?, openEdit? })`はタスクを追加し、その行のLocatorを返す
- `isTrpcUrl(url, procedure)`は指定手続きへのtRPC通信か判定する
- `STORAGE_STATE_PATH`は認証状態ファイルの絶対パス（`import.meta.dirname`基準）
- `isMutationResponse(response, procedure)`は指定した手続きを含むtRPC応答かどうかを判定する
- `waitForMutationResponse(page, procedure)`は操作前に登録し、指定した手続きの`mutation`の応答を待つ
- `waitForSuccessfulMutationResponse(page, procedure)`は指定した手続きの最初の`mutation`の応答を待ち、HTTP失敗なら例外を投げる
- `waitForTaskUpdateResponse(page)`はタスクを更新する`mutation`の応答を待つ
- `waitForPersistedTask(taskRow)`は楽観追加されたタスクが実IDへ置き換わるまで待つ
- `toggleTaskAndWaitForUpdate(page, checkbox)`はタスク状態を1段階進め、成功応答と画面状態の反映後に返る
- `setupTestList(browser, listName)`は`beforeAll`からテスト用リストを作成する
- `setupTestLists(browser, listNames)`は1つのブラウザーコンテキストで複数のテスト用リストを作成する
- `cleanupTestList(browser, listName)`は`afterAll`からテスト用リストを削除する
- `cleanupTestLists(browser, listNames)`は1つのブラウザーコンテキストで複数のテスト用リストを削除する

## 更新案内の表示

画面遷移の途中で案内が消えるのを防ぐため、先読みの時機とデータ応答を区別する。

- SvelteKitの`version.json`の定期確認と`updated.check()`は開発時に動作しないため、更新案内（`update-banner`）を表示させる試験はデータ応答（`__data.json`）の`x-sveltekit-version`を`page.route`で読み込み時と異なる値へ書き換える
- ルートレイアウトのサーバー側の`load`がパスを参照するため、別の画面の先読みと画面遷移のたびにデータ応答が返る
- ルートレイアウトのbeforeNavigateは、新しいバージョンを検知した後の画面遷移を再読み込みへ切り替え、再読み込み後は更新案内が出ない
- クリックのmousedownとホバーによる先読みは遷移の前に`__data.json`を取得するので、遷移中に書き換えたバージョンを返すと検知が遷移より先になり、応答の速い本番のビルドで更新案内が消える
- 書き換えたバージョンは画面遷移の完了をURLの変化で確かめてから返し、遷移を伴わない操作（別の画面へのリンクのホバーによる先読みなど）で検知させる
