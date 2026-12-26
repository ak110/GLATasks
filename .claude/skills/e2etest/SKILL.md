---
name: e2etest
user-invocable: false
description: >-
  app/tests/の編集、hydration、ダイアログ操作、複数ブラウザー同期、SSE制御、E2E失敗の診断と再実行に使う。
---

# E2Eテスト（Playwright）

テスト担当は、開発環境とCIで同じ利用者操作を再現し、失敗時に初回の状態から原因を調べられるようにする。

## 基本方針

実行順や開発用データにかかわらず、空の試験用DBから操作を再現できるようにする。

- テストは`app/tests/`へ置き、スタイルの変更で操作対象を見失わないよう`data-testid`を使う
- ローカルの`make test-e2e`は毎回別のComposeプロジェクトで空のDBを起動するため、CIと同様にリストの選択や利用者設定も試験自身で用意する
- `beforeAll`と`afterAll`でデータを作成・削除し、共通ヘルパーで試験用の名前を一意にする
- PlaywrightのChromiumにはブラウザー内蔵AIがないため、`page.addInitScript`でスタブする

## 失敗時の診断成果物の保持

E2Eの失敗を観測した場合は、原因調査や再実行に入る前に初回の診断成果物（trace・スクリーンショット・`error-context.md`・動画）を別の場所へ複製する。
Playwrightは実行の開始時に出力先（outputDir）を削除するため、同じ出力先で次の実行を始めると初回の資料が消える。
観測記録は`docs/development/audit-records.md`の「`.claude/skills/e2etest/SKILL.md`：失敗時の診断成果物の保持：2026年10月3日」にある。
成功した実行では保持の操作は要らない。

1. 実際の出力先を特定する。`E2E_OUTPUT_DIR`を指定した実行ではその指定先、未指定なら`test-results`とする
2. 自分のmanaged-tempの中に、その実行のための未使用の保存先を決める。出力先の外に置き、実行ごとに別の場所とする
3. `cp -a -- <出力先> <保存先>`で複製し、終了コード0を確認する
4. 失敗ログが示した資料のパスが保存先にも存在することを確認する
5. 確認を終えてから原因調査と再実行へ進む。再実行の成否にかかわらず、初回の失敗の調査には保存先の資料を使う

## 基本パターン

SvelteKitのhydration完了を待つには、次のtRPCレスポンス待ちパターンを使う。

`waitForSelector`はSSRで描画されるため即返るが、`onMount`のAPI呼び出しはまだ完了していない。
SSE接続が常時開いているため`waitUntil: "networkidle"`は利用できない。

```typescript
await Promise.all([
  page.goto("/"),
  page.waitForResponse((res) => res.url().includes("/api/trpc")),
]);
```

セレクタの曖昧さに注意する。
`button:has-text("追加")`はサイドバーのリスト追加ボタンにも一致するため、
`main button:has-text("追加")`のようにスコープを限定する。

## 複数ブラウザ・マルチタブ

ログイン状態の取り違えを防ぎ、別端末からの操作を再現する。
Playwright Testの`browser.newContext()`では、呼び出しで指定しなかったキーへ`playwright.config.ts`の`use`（`storageState`・`baseURL`・`ignoreHTTPSErrors`を含む）が既定値として入る。
このため、オプションを省略したコンテキストは共通テストユーザーでログイン済みになる。
未ログインのコンテキストや、テスト内で新しいユーザーを登録するコンテキストでは`storageState: { cookies: [], origins: [] }`を明示する。
省略すると`/auth/regist_user`などの認証画面がトップページへリダイレクトされる。
認証状態を変える場合も、共通のコンテキストオプションを基に必要な項目だけ上書きする。

複数ブラウザ（多端末同期）のテスト:

```typescript
import { makeContextOptions } from "./helpers/common.ts";

const ctx = await browser.newContext(makeContextOptions());
```

上記`ctx`を2つ生成し、終了時は`finally`で`ctx.close()`する。

## SSE・ネットワーク制御

SSEイベントを受信しない状態を再現する場合は、
`await ctx.route("**/api/events", route => route.abort())`でSSEエンドポイントへの接続だけを遮断する。
`/api/trpc`は通るので削除等の通常操作は引き続き実行できる。

指定した手続きの通信を横取りする時は、URLの完全一致ではなく`isTrpcUrl`で選ぶ。
画面は同時に始まる取得を1つの通信にまとめ、URLには`calories.summary,calories.records`のように並ぶため、完全一致では、ほかの取得と一緒に送られた時に横取りできない。
1つの手続きだけを失敗させる時は、まとめた応答のうちその手続きの結果だけを差し替える（例: `app/tests/helpers/calorie-page.ts`の`replaceRecordsResult`）。

## UI操作

内容が増えても主要操作に到達できることを確かめる。
ページ全体のスクロールを内部スクロールへ変更する場合など、高さ制約を変える作業では次をテスト設計時に確認する。

- 可変高の子要素を列挙し、各要素の公開上限と複数要素が同時に上限へ達する組合せを検証する
- 高さ制約の領域に隣接する主要操作が表示され、操作できることを検証する

### ダイアログ操作の規約

表示中のダイアログへ操作を届け、閉じた後のフォーカス復帰を確かめる。
確認・入力ダイアログは`ConfirmDialog`と`PromptDialog`を使い、共通のDialogがHTMLの`dialog`要素を開く。
ネイティブの`window.confirm` / `window.prompt`は発火しない。
そのため、e2eテストではPlaywrightの`dialog`イベント経由（`page.once("dialog", ...)`）ではなく、
ダイアログ内のボタンを直接押下する。

- 確認（削除等）は`getByRole("dialog")`スコープの削除ボタンを押す
- 入力（名前変更等）は`getByRole("dialog")`スコープの`input[type="text"]`に`fill`してから、
  同スコープの`button:has-text("変更")`をclickして確定する

ネスト時に外側ダイアログのボタンを誤選択しないよう、アクセシブル名を含む`getByRole("dialog")`でlocatorを構築する。
複数候補がある場合は`.last()`で最前面のダイアログを取り出す。
TabとShift+Tabの循環、閉じた後のフォーカス復帰、Escapeで最前面だけが閉じることを実ブラウザーで検証する。
固定時間の待機では遅い応答を待ちきれないため、操作成功の応答と画面状態を待つ。

### クリップボード操作

クリップボードを使うテストでは、操作前に権限を付与してから`navigator.clipboard.readText()`で検証する。

```typescript
await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
await taskRow.locator('[data-testid="task-copy-btn"]').dispatchEvent("click");
await taskRow
  .locator('[data-testid="task-copy-menu"]')
  .waitFor({ timeout: 15000 });
await taskRow.locator('[data-testid="task-copy-all"]').dispatchEvent("click");
const copied = await page.evaluate(() => navigator.clipboard.readText());
expect(copied).toBe(`${title}\n\n${notes}`);
```

## モバイルテスト

モバイル幅での表示と実タッチ操作を分けて検証する。
`playwright.config.ts`の`mobile-chrome`プロジェクトはモバイルブレークポイントの回帰検知用。
`viewport`のみPixel 5サイズへoverrideする構成を採用している（完全なmobile emulationではない）。
実タッチ入力でのD&D動作確認はChrome DevToolsのデバイスエミュレーション等で手動検証する。

高さ制約の回帰テストを追加または変更する前に、`playwright.config.ts`の`testMatch`と`testIgnore`を読み、
対象ファイルがデスクトップとモバイルのどちらで実行されるかを確認する。
高さ制約の領域と隣接する主要操作への到達性は、デスクトップと該当するモバイルテストの双方で検証する。

## 状態依存テストのリセット

前回の失敗が次の検証に影響しないよう、開始時に状態をそろえる。
ユーザー設定（`users.preferences`等のサーバー側状態）に依存するテストは、
前回テスト失敗時の状態が残ると正しく動作しない。
本題の検証に入る前に冒頭で必ず初期状態へリセットしてから進める。
`afterEach`でのリセットだけではテスト失敗時に巻き戻らないため、冒頭での明示的リセットを優先する。

## 共通ヘルパーの利用

接続先と認証状態を全テストでそろえるため、共通ヘルパー（`app/tests/helpers/common.ts`）を利用する。
接続先や認証状態、リスト操作や応答待ちを選ぶ時は、環境ごとの設定と待機条件を確認するため`.claude/skills/e2etest/references/playwright.md`「共通ヘルパー」を読む。

テスト用リストの作成・削除は公開UI（サイドバーのリスト追加と削除ダイアログ）を操作する。
開発用のViteモジュールから操作するとproductionで再現できない。

## 開発サーバーとCIで同じ仕組みを観測に使う

ローカルの`make test-e2e`は開発サーバー、CIはproductionビルドを対象にする。
テストデータの作成・削除と、試験が観測のきっかけにする仕組み（バナーの表示、通知、状態の変化など）は、両方の環境で働く公開の操作や応答から選ぶ。
片方の環境だけで働く仕組みを使うと、ローカル検証の合否がCIと一致しなくなる。

更新案内の試験では、開発時にも検知できるように`.claude/skills/e2etest/references/playwright.md`「更新案内の表示」を読み、画面遷移後の先読みでバージョンが変わったデータ応答を返す。
観測に新しい仕組みを使う場合は、`make test-e2e E2E_GREP="パターン"`で開発サーバーでも成功することを確かめる
