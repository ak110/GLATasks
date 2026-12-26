# 画面のスタイルとダークモード

画面の実装担当は画面幅や配色が変わっても操作に到達でき、文字と状態を見分けられる表示を保つ。

## 共通のコンポーネントと定義

画面を移っても、同じ役割のものが同じ見た目で同じように動き、同じ位置にあるように、画面を足す時も直す時も次の表から選ぶ。
コンポーネントは`app/src/lib/components/`、`〜Class`の定義は`app/src/lib/components/ui/styles.ts`、文字・色・角丸・影の値の表は`app/src/app.css`の`@theme`にある。
`showErrorToast()`は`app/src/lib/client/ui/toast-store.svelte.ts`、`isSubmitKey()`は`app/src/lib/client/ui/submit-key.ts`にある。
合うものがなければ、画面に直接書かず、役割の名前でコンポーネントか定義を足して、この表にも載せる。
ESLintの`glatasks/shared-ui`は、画面に直接書いたボタン・入力欄・見出し・枠・表などの見た目を見つける。
文字の色、タグの印、`ui/`と`layout/`の中、位置と動きは調べないので、ESLintが何も指摘しなくても表と見比べる。
`glatasks/irreversible-action`は、「削除」「破棄」「上書き」など元に戻せない動詞で終わる操作に、危険な操作用のコンポーネントを使っていない所を見つける。
新しい動詞を使う時は、`eslint-rules/irreversible-action.js`の`IRREVERSIBLE`に足す。
理由があって直接書く所だけ、抑止コメントに理由を書く。

### 画面の骨格

| 役割                                                | 使うもの                                        | 使い方                                                                                               |
| --------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| ログイン後の画面                                    | `layout/PageBody.svelte`                        | 題名（`title`）を左上、画面全体の操作（`actions`）をその右に置く。本文の幅と余白は`PageBody`が決める |
| 1つの用件だけの画面（ログイン・許可・共有・エラー） | `layout/CardPage.svelte`                        | 題名、送信の失敗（`error`）、本文、別の画面への案内（`footer`）を1枚に収める                         |
| 区画                                                | `cardClass`と`sectionTitleClass`の見出し        | 区画どうしは20px（`gap-5`・`space-y-5`）、見出しと中身は12px（`mb-3`）空ける                         |
| 区画の中の小見出し                                  | `subsectionTitleClass`                          |                                                                                                      |
| 枠に入れる一覧の行                                  | `rowCardClass`                                  |                                                                                                      |
| 表                                                  | `tableClass`・`tableHeadClass`・`tableRowClass` | セルは`p-2`、数値は右寄せ、行の操作は右端の`menu`のアイコンのメニューに置く                          |

### ボタン

| 役割                                                 | 使うもの                                                                                                                    |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 主な操作（追加・保存・ログインなど）                 | `ui/Button.svelte`の`variant="primary"`                                                                                     |
| 補助の操作（キャンセル・再試行・表示の切り替えなど） | `variant="secondary"`                                                                                                       |
| 元に戻せない操作（消す・上書き・使えなくする）       | `variant="danger"`。確認ダイアログを通し、確定のボタンと、ダイアログを開くボタンの両方に使う                                |
| 青い帯の上の操作                                     | `variant="banner"`、帯に2つ並ぶ時の従の操作は`bannerSecondary`                                                              |
| タイマーの開始・一時停止・時間の増減                 | `variant="timerStart"`・`timerPause`・`timerAdjust`                                                                         |
| アイコンだけの操作                                   | `ui/IconButton.svelte`。`aria-label`と`title`を付ける。削除は`tone="danger"`、色の付いた面の上は`tone="inherit"`            |
| アイコン                                             | `ui/Icon.svelte`。ボタンの中だけなら標準の大きさ、文字と並べる時は`size="text"`。形は`ui/icons.ts`に役割の名前で足す        |
| 選んだ状態を保つ切り替え                             | `ui/ToggleButton.svelte`                                                                                                    |
| リンクなど、`<button>`にできない要素                 | `ui/button.ts`の`buttonClass()`                                                                                             |
| ファイルを選ぶ`<label>`                              | `ui/button.ts`の`filePickerClass`。中の`<input type="file">`は`sr-only`にし、処理中は`aria-disabled`を付けて`click`を止める |

- アーカイブのように画面から元に戻せる操作は、確認ダイアログを通す時も`danger`にしない。品目CSVのインポートのように内容しだいで上書きになる操作は、上書きになる時だけ確認し、確定のボタンだけを`danger`にする
- ダイアログの取り消しは`dialogs/CancelButton.svelte`を使う（閉じる処理をダイアログから受け取るため、外では働かない）。アイコンだけの破棄は`delete`を使う。`close`のアイコンは、閉じる操作と、条件やタグを外す操作だけに使う
- 大きさは標準の`md`を使う。`size="lg"`は、ダイアログや`CardPage`の用件を終える確定と取り消しだけに使い、押しやすくする
- `IconButton`の`size="touch"`は、スマートフォンで押す一覧の行の操作に使い、44px以上を確保する
- `class`には、余白・幅・表示条件など置く場所の指定だけを書く
- メニューは、開くボタン（アイコンは表の行が`menu`、リストが`menuVertical`）と一覧を囲む要素に`app/src/lib/actions/menu.ts`の`menuBehavior`を付け、一覧に`menuFrameClass`と`data-menu-frame`を付ける。`data-menu-frame`がないと、矢印キーとフォーカスの復帰が働かない。項目は`menuItemClass`・`menuDangerItemClass`を使う

### 入力と文字

| 役割                                       | 使うもの                                                          |
| ------------------------------------------ | ----------------------------------------------------------------- |
| 入力欄・選択欄・複数行の入力欄             | `inputClass`。幅は`w-full`などを足す                              |
| 入力欄の上に置くラベル                     | `fieldLabelClass`                                                 |
| 入力欄の横に置くラベル、入力欄を囲むラベル | `labelTextClass`                                                  |
| ラベルを横に置いた欄を1行に並べる          | 全体に`inlineFieldsClass`、ラベルと欄の組ごとに`inlineFieldClass` |
| チェックボックスとラジオボタン             | `choiceInputClass`。囲むラベルは`choiceLabelClass`                |
| 画面や区画の説明                           | `leadTextClass`                                                   |
| 入力欄の下の補足、日時などの付随情報       | `hintTextClass`                                                   |
| 1件もない時の表示                          | `emptyTextClass`で「〜はありません」と書く                        |
| 文中と文末のリンク                         | `linkClass`                                                       |
| タグや状態の印                             | `chipClass`に色を足す                                             |

### 知らせと待ち

| 場面                         | 使うもの                                                                                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 画面のデータを取得できない   | `ui/QueryError.svelte`。その場に「〜を取得できませんでした。」と再試行を出す                                                               |
| 入力の誤り                   | 入力欄の下に`errorTextClass`。フォーム全体の誤りは`errorBoxClass`をフォームの上に出す                                                      |
| 保存などの操作の失敗         | `showErrorToast(describeFailedOperation(error))`。書きかけの入力は残す                                                                     |
| 前回の書きかけが残っている   | `ui/DraftRestore.svelte`を欄の上に置く。残す手順は、ダイアログ以外のフォームでも`dialogs.md`「ダイアログ」の`createDraft`の項目に従う      |
| 書きかけの後に内容が変わった | `ui/DraftChoice.svelte`。両方を並べて選ばせる                                                                                              |
| 自動で始まる処理の失敗       | `PageBody`の`failure`に`errorBoxClass`の文を渡す。本文の下に場所を取るので、入力欄を覆わない                                               |
| 保存や取得の途中             | `ui/BusyIndicator.svelte`。ダイアログでは`DialogActions`の`busy`に渡し、左寄せのボタンと見出しでは右に置き、二重に送る操作だけを無効にする |
| 2つの内容を並べて見比べる枠  | `comparedTextClass`                                                                                                                        |
| 失敗を表す面の色             | `errorToneClass`                                                                                                                           |

### 操作のそろえ方

- 1行の入力欄はEnter、複数行の入力欄は`isSubmitKey()`（Ctrl+Enter）で送信する。1行の入力欄は`<form>`に入れ、変換中のEnterで送信しないようにする
- ラベルは欄の上に置く。カロリーの記録・品目・自動記録の編集とタスクの編集は、下の「残している違い」に従う。定期TODOの頻度や月日のように、幅の短い欄が続く所は、縦に長くしないよう`inlineFieldClass`でラベルを横に置く。1行に並べて追加するフォームだけは、`sr-only`のラベルと`placeholder`で示す
- ラベル・補足・エラーの文は自分の欄に、見出しは自分の中身に、次の組より近く置く。補足とエラーの文は`aria-describedby`で欄に結び付ける。画面やダイアログ、操作の後だけ出る文を足したら、それを表示した状態で`app/tests/helpers/grouping.ts`の`expectGroupsReadable()`を呼ぶ試験も足す。この試験が測る文は、`label`か`aria-describedby`で欄に結び付いた文と、見出しだけである
- 送信できない入力は、送信を止めた理由を欄の下に出して、欄へフォーカスを移す。`<form>`の中の空欄だけなら`required`でよい
- 確認ダイアログは、題名を`リストの削除`のように対象と操作で付け、本文は「〜しますか」に全角の疑問符を付けて尋ねる。確定のボタンには「削除」のように結果の動詞を書く
- 一覧の項目の編集は、一覧の中で欄を開かず`dialogs/Dialog.svelte`で開く。名前1つだけの変更は`dialogs/PromptDialog.svelte`を使う
- 新しく作る時の確定は「追加」、変更した内容の確定は「保存」とする

### 残している違い

| 場所                                    | 違い                                                                                         | 理由                                                                                        |
| --------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| タスク画面                              | `PageBody`を使わず、リストとタスクを左右に並べる                                             | それぞれを別にスクロールし、狭い幅では1つずつ表示する。全体の幅は`PageBody`と同じ           |
| `Header.svelte`の検索欄・選択欄・ボタン | 低い高さ                                                                                     | スマートフォンでも1行に収まる                                                               |
| タスクの追加欄                          | 入力欄ではなく、外側のフォームに枠を付ける                                                   | 入力欄・添付・TODOの指定を1つの枠にまとめる                                                 |
| タイマーの残り時間の編集欄              | 大きな文字                                                                                   | 残り時間の表示と同じ大きさのまま、その場で直せる                                            |
| `TagEditor.svelte`のタグを外すボタン    | 余白と背景を付けない                                                                         | 小さなタグの中に置く                                                                        |
| `offline.html/+server.ts`               | 見た目をCSSで書き写す                                                                        | 通信できない時は共通のCSSを読み込めない。`CardPage`・`Button`・値の表を変えたら合わせて直す |
| カロリーの記録・品目・自動記録の編集    | 幅があればラベルを欄の左に置く（`sideFieldsClass`・`sideFieldClass`）                        | 利用者の指定。値が入った欄でも意味が分かり、縦に長くしない                                  |
| 翻訳画面                                | `PageBody`の`wide`で本文を1280pxまで広げる                                                   | 利用者の指定。長い文章を広い欄で読み書きする                                                |
| タスクの編集                            | 「内容」「タグ」「リスト」のラベルを`aria-label`だけにし、内容欄は狭い幅でも10行のままにする | 利用者の指定（`20261224-131848-525.md`）                                                    |
| タスク一覧の行の編集・コピー・開閉      | どの幅でも縦1列に並べ、ほかの印を同じ列に入れない                                            | 利用者の指定（`20261224-131848-525.md`）。長文の行で、ボタンの下の余白を広げない            |

## Tailwind CSSの規約

クリックできる場所と各領域の境界を明確にする。

- 線の色は`border-line`、入力欄の枠は`border-control`とする（色を付けない`border`は文字の色になり、強すぎるため）
- クリック可能な要素（`<label>`、`<button>`、`<a>`、`<input type="checkbox">` など）には `cursor-pointer` を付与する
- ヘッダー: 共通コンポーネント `Header.svelte` を使用する。重なり順は`UI_LAYERS.header`、他は`min-h-12 shrink-0 flex-wrap border-b border-line bg-surface`とし、折り返した操作が隠れないよう内容に合わせて高さを変える
  - ナビとアカウントは小画面でアイコンのみ、`sm`以上でアイコンとラベルを表示し、アクセシブルな名前を付ける
  - 通常のモバイル幅（360・390・412px）の通常状態では、検索・表示切替を含む主要操作を1行に収める。PCのナビラベルも保つ
  - 320pxなど幅が足りない状態や、検索フォーカス・読み込み表示で必要な幅が増える状態では、操作への到達性を優先する。右側の操作群を必要に応じて折り返し、高さは内容に合わせて増やす。通常状態の1行と限界時の到達性を分けて検証する
  - 折り返しで本文が欠けないよう、呼び出し元はルートレイアウトの縦flexに残りの高さの配分を任せる
  - 今の画面の項目は、リンクにせず`text-primary`と`border-b-2 border-primary`を付ける。ほかの項目は`text-sub`と`border-b-2 border-transparent`とする
- スクロールバーの有無でヘッダー右側の操作が横へずれないよう、本文内でスクロールさせる
  - ルートレイアウト（`+layout.svelte`）は`flex h-screen flex-col`とし、バナーの領域と各ページの描画内容を縦に並べる
  - 各ページは最上位に`Header.svelte`とページ本体（`PageBody.svelte`など）を兄弟として置く。両者はルートレイアウトの縦flexの直接の子となり、ページ本体がヘッダーの実高さを除いた残りの高さを占める
  - `PageBody.svelte`と`CardPage.svelte`は、中で`PageScrollArea.svelte`を使い、ヘッダーの下だけをスクロールさせる。タスク画面はサイドバーと本文を並べる`min-h-0 flex-1`の領域をページ本体とし、その内側の各領域をスクロールさせる
    - `PageScrollArea.svelte`は`relative min-h-0 flex-1 overflow-y-auto`を持ち、`data-testid="page-scroll-area"`を付与する
    - `relative`は絶対配置の子孫の含有ブロックをスクロール領域へ固定する。
      位置指定の祖先が無い絶対配置の要素は初期包含ブロックを基準に配置されるため、
      `sr-only`のような要素がスクロール領域の外側へ出て文書ルートの高さが増える
- タグバッジの色は`app/src/lib/tag-palette.ts`に集約し、同じタグの色が画面間でずれるのを防ぐ
  - 値の表の`tag-〜`の8色から`getTagColorClass()`経由で取得する
- `th`など標準の文字装飾を持つ要素の中へフォームコントロールを置く場合は、`font-normal`などで字体を明示する
  - Preflightが`input`・`button`・`select`・`textarea`へ`font: inherit`を適用するため、これらは祖先の字体を継承する
  - `th`はHTML標準の初期スタイルが`font-weight: bold`のため、`thead`へ置いた検索欄は入力文字とプレースホルダーが太字になる
  - 継承した字体はhappy-domを使うVitestのコンポーネントテストでは観測できない。`app/tests/`配下のPlaywrightテストで算出スタイルを検証する

## UI文言

次の操作を判断しやすいように、画面の説明・通知・エラー文は敬体にそろえる。短い見出し・ラベル・ボタン名は体言止めまたは簡潔な操作名とする。

## 文字・色・角丸の値

手本、強弱の付け方、アイコンの選び方、文字の大きさの下限は`docs/DESIGN.md`に従う。
値は`app/src/app.css`の`@theme`（明）と`:root.dark`（暗）の1枚の表に書き、画面とコンポーネントは名前で選ぶ。
共通のCSSを使えない次の3か所には値の写しがあるので、表を変えたら合わせて直す。

- `routes/offline.html/+server.ts`
- `static/manifest.webmanifest`の`background_color`
- `ui/styles.ts`の`FAVICON_BADGE_COLOR`

Tailwindの既定の色・文字の大きさ・角丸・影は消してあるので、`bg-blue-600`・`text-lg`・`rounded`・`shadow`を書いても何も付かない。
色を指定しない文字、チェックボックスの色、フォーカスの枠も`app.css`の`@layer base`で表の値にしてある。
名前が明暗の両方の値を持つので、`dark:`で色を書き分けない。
`app/src/lib/components/ui/theme-table.test.ts`は、次のものを見つける。

- Tailwindの既定の名前（`bg-blue-600`など）と、`bg-[#…]`のような色の直書き
- `.svelte`に書いた絵文字と主な記号
- 値の写しに残った、表のどこにもない色
- `textPairs`に並べた組の対比の不足

名前の綴り違い、`text-[12px]`のような大きさの直書き、並べていない組の対比は見つけない。
文字と面の新しい組を使う時は`textPairs`に足す。

| 名前                                            | 用途                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------- |
| `page`・`surface`                               | 画面の地／その上に載せる面（ヘッダー、区画、一覧、ダイアログ、入力欄）    |
| `hover`                                         | 行とメニューの項目のホバー                                                |
| `body`・`sub`・`hint`                           | 文字の3段。本文と見出し／説明とアイコン／補足・日時・メモ・完了したタスク |
| `line`・`control`                               | 区切り線と区画の枠／入力欄の枠                                            |
| `button`・`button-hover`                        | 補助のボタンの面                                                          |
| `primary`・`primary-quiet`・`on-primary`        | 主な操作・リンク・現在地／選択中の淡い面／主な色の上の文字                |
| `danger`・`danger-quiet`                        | 危険な操作と失敗の文字／その淡い面                                        |
| `danger-fill`・`on-danger`                      | 危険な操作の確定・件数の印・完了の通知の面／その上の文字                  |
| `success`・`warning`（淡い面は`〜-quiet`）      | 目標内・開始／注意・一時停止・未送信                                      |
| `focus`・`backdrop`                             | フォーカスの輪／ダイアログの後ろ                                          |
| `text-sm`・`text-base`                          | 補足14px／本文と操作16px                                                  |
| `text-xl`・`text-2xl`                           | 区画の見出し20px／画面の題名24px                                          |
| `text-3xl`・`text-4xl`                          | 残り時間と残りkcalの数値だけ                                              |
| `rounded-chip`・`-control`・`-block`・`-dialog` | 印4px／ボタンと入力欄6px／区画とメニュー8px／ダイアログ12px               |
| `shadow-overlay`                                | メニュー・ダイアログ・通知の影                                            |
