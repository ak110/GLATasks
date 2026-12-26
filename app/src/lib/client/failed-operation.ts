import type { RouterInputs } from "#lib/client/trpc.ts";

type ProcedurePath = {
  [
    Domain in keyof RouterInputs & string
  ]: `${Domain}.${keyof RouterInputs[Domain] & string}`;
}[keyof RouterInputs & string];

export interface FailedOperation {
  name: string;
  changesData: boolean;
}

// pyfltr: allow-comment — 同じ画面で一斉に取得するものは、通信断で通知が積み重ならないように同じ名前にする。通知は同じ文を1件にまとめる。
const OPERATION_NAMES: Record<ProcedurePath, string> = {
  "security.list": "パスキーの取得",
  "security.beginVerification": "本人確認の開始",
  "security.manage": "ログイン方法の変更",
  "users.getPreferences": "設定の取得",
  "users.updatePreferences": "設定の保存",
  "calories.items": "カロリーの取得",
  "calories.createItem": "品目の追加",
  "calories.updateItem": "品目の変更",
  "calories.deleteItem": "品目の削除",
  "calories.records": "カロリーの取得",
  "calories.allRecords": "カロリーの取得",
  "calories.createRecord": "記録の追加",
  "calories.updateRecord": "記録の変更",
  "calories.deleteRecord": "記録の削除",
  "calories.summary": "カロリーの取得",
  "calories.importItems": "品目のインポート",
  "calories.importRecords": "記録のインポート",
  "calories.bulkCreateRecords": "記録の一括追加",
  "calories.bulkDeleteRecords": "記録の一括削除",
  "calories.autoRecords": "カロリーの取得",
  "calories.createAutoRecord": "自動記録の追加",
  "calories.updateAutoRecord": "自動記録の変更",
  "calories.deleteAutoRecord": "自動記録の削除",
  "lists.list": "リストの取得",
  "lists.create": "リストの追加",
  "lists.rename": "リスト名の変更",
  "lists.delete": "リストの削除",
  "lists.archive": "リストのアーカイブ",
  "lists.unarchive": "リストのアーカイブ解除",
  "lists.clear": "完了済みタスクの非表示",
  "lists.merge": "リストの統合",
  "tasks.list": "タスクの取得",
  "tasks.get": "タスクの取得",
  "tasks.archiveTagCandidates": "タスクの取得",
  "tasks.listPage": "タスクの取得",
  "tasks.findArchivePage": "タスクの取得",
  "tasks.searchPage": "タスクの検索",
  "tasks.restore": "タスクの復元",
  "tasks.reorderArchivePage": "タスクの並び替え",
  "tasks.listActive": "タスクの取得",
  "tasks.create": "タスクの追加",
  "tasks.update": "タスクの変更",
  "tasks.search": "タスクの検索",
  "tasks.reorder": "タスクの並び替え",
  "attachments.create": "ファイルの添付",
  "attachments.delete": "添付ファイルの削除",
  "attachments.download": "添付ファイルの取得",
  "schedules.list": "定期TODOの取得",
  "schedules.create": "定期TODOの追加",
  "schedules.update": "定期TODOの変更",
  "schedules.delete": "定期TODOの削除",
  "timers.list": "タイマーの取得",
  "timers.reorder": "タイマーの並び替え",
  "timers.create": "タイマーの追加",
  "timers.update": "タイマーの変更",
  "timers.delete": "タイマーの削除",
  "timers.start": "タイマーの開始",
  "timers.pause": "タイマーの一時停止",
  "timers.reset": "タイマーのリセット",
  "timers.adjust": "タイマーの時間の変更",
  "timers.setTime": "タイマーの時間の変更",
  "timers.stop": "タイマーの停止",
};

const failedOperations = new WeakMap<Error, FailedOperation>();

// pyfltr: allow-comment — 手続きの名前では利用者の操作が分からない呼び出しに、`trpc`の第2引数で渡す。
export function operationContext(name: string) {
  return { context: { operationName: name } };
}

export function rememberFailedOperation(
  error: Error,
  op: { path: string; type: string; context: Record<string, unknown> },
): void {
  const { operationName } = op.context;
  failedOperations.set(error, {
    name:
      typeof operationName === "string"
        ? operationName
        : OPERATION_NAMES[op.path as ProcedurePath],
    changesData: op.type !== "query",
  });
}

export function failedOperationOf(error: unknown): FailedOperation | undefined {
  return error instanceof Error ? failedOperations.get(error) : undefined;
}
