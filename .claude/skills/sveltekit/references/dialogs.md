# ダイアログと画面コンポーネント

実装担当は画面が変わっても同じ操作で入力・確定・キャンセルできるようにする。

## ダイアログ

操作中のフォーカスをダイアログ内に保つため、共通のDialogがHTMLの`dialog`要素を`showModal()`で開く。
Dialogがフォーカスの移動、Tabの循環、背景の操作抑止、閉じた後のフォーカス復帰を担当する。
各ドメインのダイアログは内容と確定操作を担当する。

- `globalThis.confirm`、`globalThis.prompt`、`globalThis.alert`の代わりに`ConfirmDialog`と`PromptDialog`を使う
- ✕とEscapeはダイアログ全体を閉じる。定期TODOのように一覧と入力を1つのダイアログで切り替える時は、キャンセルだけが一覧へ戻る（`CancelButton`の`onclick`）
- 確認・入力ダイアログは`onCancel`、`onConfirm`、`onSubmit`を使い、汎用ダイアログの`onClose`とは区別する
- ダイアログはタイトルと✕ボタンを持つ。確定の操作があるダイアログは、押しやすい大きさのキャンセルも確定の隣に置く（`CancelButton.svelte`）
- 入力は確かめずに閉じて残し、次に開いた時は空か保存済みの内容で始めて、利用者がボタンを押した時に戻す。画面へ直接置くフォームも同じ手順で残す。`app/src/lib/client/ui/drafts.svelte.ts`の`createDraft`を使い、キーは`draft-keys.ts`に足す
  - 開く時に`open()`、閉じる時に`close()`を呼ぶ。送る時は`submission()`を控え、送信を`submitDraft()`に渡す（成功した時だけ消し、同じ内容を二重に送らない）
  - 書きかけを戻すボタンは`ui/DraftRestore.svelte`で欄の上に置き（消えた後も場所を残し、欄を動かさない）、別の端末の変更との選択は`ui/DraftChoice.svelte`で示す。選ぶまでは入力欄を隠す
  - 入力欄を囲む要素に`data-draft`を付ける。付けないと、`user-busy.ts`が同じ入力を二重に扱う
  - パスワードなどの秘密の値には使わない。名前1つだけの入力は残さなくてよい
- 本文の余白とスクロールはDialogが担当する。中身に外側の余白や高さの上限を付けない
- 確定と取り消しは`DialogActions.svelte`で右下に並べ、キャンセル、確定の順に置く。待ちの表示は`busy`に渡す。待つ間にボタンが動かないよう、ボタンの上の余白に出る。送信中の確定のボタンは、`disabled`でなく`Button`の`busy`で示す。`disabled`では、押したボタンからフォーカスがダイアログの外へ出る。`busy`はクリックを止める。フォームからも送れるため、送信処理の始めでも二重送信を止める。それ以外の補助の操作は`aside`で左下に置く。スマートフォンで開いた時に確定の操作が画面に収まるよう、高い入力欄は画面の高さに合わせて低くする（タスクの編集の内容欄は例外で、10行にする。理由は`.claude/skills/sveltekit/references/style.md`「残している違い」）
- タイトルの見出しを`aria-labelledby`で参照し、タイトルが無い場合は`aria-label`を指定する
- ネストしたダイアログは後から`showModal()`で開き、top layerの順序を使う
- Escapeは最前面のダイアログだけを閉じる。背後の画面まで閉じる二重処理を防ぐため、ドメインのwindow keydownではなく共通のDialogに任せる
- 入力内容が失われないよう、ダイアログを開いている間は接続回復による自動リロードを抑止する
- アクセシブル名や入力のラベルを変える前に、コンポーネントテストとPlaywrightの`getByRole`と`getByLabel`の期待値を確認する

確認、入力、画像拡大、リストのマージ、定期TODO、タイマー作成、タスク編集、カロリー編集で同じDialogを使う。
TabとShift+Tabの循環、閉じた後のフォーカス復帰、ネストしたEscapeの動作は実ブラウザーで確認する。

## メニュー、バナー、添付

操作方法と表示の優先順位を画面間でそろえる。
メニューの開閉・配置（Popover APIとCSS anchor positioning、非対応ブラウザーのフォールバック）・外側クリック・Escape・矢印キー・項目押下時のフォーカス復帰は`ui/ActionMenu.svelte`が担当する。
要素の削除などでフォーカスが`body`へ落ちた時の復帰は`app/src/lib/client/ui/restore-focus.ts`の`focusIfLost`・`restoreFocusAfterTick`を使う。
更新と接続回復の案内は`ui/ReloadBanner.svelte`を使う。
バナー、Toastなどの重なり順は`UI_LAYERS`を使う。
失敗の通知は画面の右下に出し、ダイアログを開いている間は見出しと本文の間に入れる。
出る時も消える時も押したボタンの位置を保つ（`app/src/lib/client/ui/notification-layer.ts`）。
ボタン、入力欄、知らせの見た目は`style.md`「共通のコンポーネントと定義」から選ぶ。

添付ファイルのサムネイル、画像の読み込み失敗、ファイル選択、ドロップ、貼り付けは共通処理を使う。
タスクのメモが省略されているかの判定とサイズ変更の監視も共通処理を使う。
各コンポーネントのpropsは`interface Props`で定義し、`let { ... }: Props = $props()`で受ける。
