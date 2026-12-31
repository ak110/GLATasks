---
verified-digest: 2cfc7f76244f12569e698fb7a4f2a0c224d4869f319ee534a3daf07ee257545d
name: outbox-state-check
user-invocable: false
description: >
  未送信の操作と下書きの変更時に、別タブの引き継ぎ、ID確定、再送の前後で表示と入力を保つかを確認する。
verifies:
  - app/src/lib/client/outbox/index.ts
  - app/src/lib/client/outbox/operations.ts
  - app/src/lib/client/outbox/outbox.svelte.ts
  - app/src/lib/client/outbox/outbox.svelte.test.ts
  - app/src/lib/client/outbox/overlay.ts
  - app/src/lib/client/outbox/overlay.test.ts
  - app/src/lib/client/outbox/record-rebase.ts
  - app/src/lib/client/outbox/record-rebase.test.ts
  - app/src/lib/client/outbox/store.ts
  - app/src/lib/client/tasks/task-cache.ts
  - app/src/lib/client/ui/drafts.svelte.ts
  - app/src/lib/client/ui/drafts.svelte.test.ts
  - app/src/lib/components/tasks/TaskAddForm.svelte
---

# 未送信の操作と下書きの有界網羅テスト

未送信の操作や下書きを変更する担当は、再送が済むまでに別の画面で変更が加わっても、同じ操作を二重に反映せず、入力を失わないことを確かめる。

## 確かめる順序と結果

次のコマンドで、出力の件数が表の各行の組み合わせの数と一致することを確かめる。

```bash
pnpm --dir app exec vitest run --silent=false outbox.svelte.test.ts overlay.test.ts record-rebase.test.ts drafts.svelte.test.ts -t 有界網羅
```

| 対象                 | 組み合わせ                                                                              | 確かめる結果                                              |
| -------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| タスクの追加         | 一覧と変更が確定の前か後か、編集・移動・完了の12通り                                    | 1行のキーを保ち、後続の送信先を確定IDにする               |
| 完了切替             | 永続化の可否、本文保存の位置、失敗回数の12通り                                          | 失敗した切替を次の比較元にしない                          |
| 別タブの追加確定     | タスクと記録、一覧の有無、通知の届き方、追記の有無の16通り                              | 再取得を待つ間も行と下書きを保つ                          |
| 送信中のタブを閉じる | 同じ本文や別の本文への書き直しと、送信前の終了後に衝突するか、送信後に終了するかの9通り | 新しい入力を残し、送った本文を1回だけ反映する             |
| 衝突                 | 引き継ぎの時点と、破棄・再送・再送の応答喪失の9通り                                     | 破棄か上書きを選ぶまで内容を保ち、上書きは1回だけ反映する |
| 記録の追加           | 一覧、確定応答、後続の変更2件の成否の16通り                                             | 同内容の既存行を残し、失敗した変更を合計から除く          |
| 続けて追加した記録   | 先と後のどちらが確定するかと、後の追加を保存する時点の3通り                             | 片方が未送信のまま開き直しても2件を表示する               |
| 記録の比較元         | 受付、編集開始時点、対象、日時・数量の変更の32通り                                      | 先の保存を反映する項目だけ比較元を進める                  |
| 下書き               | 種類、ID確定時点、開き直し、送信結果、追記の48通り                                      | 再送を止め、失敗した入力と送信後に加えた入力を残す        |

送信先と端末の保存先はテスト用に置き換え、時刻と応答を試験側で進める。
実際のブラウザーでのタブ間通知や保存は、変更に関係する `app/tests/offline-edit.test.ts` などの画面操作で確かめる。

## 変更を反映する

操作や割り込みを増やしたら、該当する組み合わせ、期待する結果、到達数と上の表を合わせて更新する。
失敗したら、仮IDと確定ID、送信前後の比較元、最後に書き足した値のうち、どれが最初に期待値と異なったかを調べる。
修正後に有界網羅テストと関連する画面操作が通ったら、検証記録を更新する。

```bash
uvx --exclude-newer-package pyfltr2=false --from pyfltr2 pyfltr verification-sync --update .claude/skills/outbox-state-check/SKILL.md
```
