# Save To GLATasks Chrome拡張機能

現在のページのタイトルとURLをGLATasksに保存するChrome拡張機能の開発者向け情報。

利用者向けのインストール手順・使い方は
[docs/guide/chrome-extension.md](../docs/guide/chrome-extension.md)を参照。

## 重要な設定

接続先ドメインは`background.js`・`popup.js`内に`https://glatasks.tqzh.tk`を直接記述している。
別ドメインへ向ける場合は両ファイルの該当箇所を直接編集する。

`manifest.json`に宣言している権限:

- `activeTab` — 拡張機能のボタンや右クリックメニューを操作した時に、そのタブのURLとタイトルを取得
- `contextMenus` — 右クリックメニューの追加

新しいタブを開くだけなら権限は要らないため、閲覧中の全タブを読める`tabs`は宣言しない。
