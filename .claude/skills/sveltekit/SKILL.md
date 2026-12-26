---
name: sveltekit
user-invocable: false
description: >-
  Svelte・TypeScript・CSSの編集、ダークモード、ダイアログ、tRPC、画面状態、D&D、Vitestの作業に使う。
---

# SvelteKitの実装規約

開発担当はGLATasksの画面とサーバーで同じデータを扱い、画面間で操作や表示をそろえる。
SvelteのマークアップとTailwindのクラス順はPrettierと両プラグインで一緒に整形し、ESLintとtypescript-eslint・eslint-plugin-svelteでlintする。
`svelte-check`は`pyproject.toml`のcustom-commandsでpyfltrから実行する。

## 編集対象ごとの判断

変更先と利用側の動作をそろえるため、途中で対象が増えた場合も編集前に該当資料を全文読む。

- 画面やコンポーネントを足す・変える時は、同じ役割の見た目・動き・配置をそろえるため、`.claude/skills/sveltekit/references/style.md`「共通のコンポーネントと定義」から使うものを選ぶ。スタイル、Tailwind、ダークモードでも同じ資料を読む
- ダイアログ、メニュー、バナー、添付表示では、フォーカスや重なり順を保つため`.claude/skills/sveltekit/references/dialogs.md`を読む
- tRPC、operations、api、入出力スキーマ、SSEでは、入力・所有権・通知の仕様を合わせるため`.claude/skills/sveltekit/references/trpc.md`を読む
- 画面状態、共有モジュール、ルーティング、rune、D&Dでは、状態とモジュールの共有方法をそろえるため`.claude/skills/sveltekit/references/client.md`を読む
- Vitestの設定、DOMテスト、onMountを含むモジュールのテストでは、実行環境を正しく選ぶため`.claude/skills/sveltekit/references/testing.md`を読む

## 共有スキーマとデータ

ブラウザー、サーバー、Vite変換を経ないPlaywrightのいずれでも`app/src/lib/schemas.ts`を読み込める状態を保つ。
CJSだけの依存を使うスキーマはサーバー専用のファイルに分け、Viteの`ssr.noExternal`も設定する。
分離例は`app/src/lib/server/schedule-schemas.ts`の冒頭コメントを参照する。

ユーザー設定のスキーマを狭める時やJSON内のキーを変える時は、safeParseの失敗で設定全体が空として扱われるため、同じマイグレーションで既存設定を移行する。
text系は文字数が同じでも保存容量が異なるため、UTF-8のバイト長でDB列の上限を検証する。
`MAX_TASK_TEXT_BYTES`と暗号化処理を参照し、base64で約4/3倍に膨らんでもHTTP本文の上限に収まることを確かめる。
DBスキーマ生成が列の追加と改名を問う場合は、既存列の誤削除を防ぐため対話端末を割り当てて応答し、生成SQLを検収する。
