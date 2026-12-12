import { formatLocalIso } from "#lib/date-time.ts";

const failures = {
  schedule:
    "[scheduler] 定期TODOの処理に失敗しました。次の周期で再試行します。予定の繰り返し条件とDBの状態を確認してください。",
  calorie:
    "[scheduler] カロリー自動記録に失敗しました。次の周期で再試行します。自動記録の設定とDBの状態を確認してください。",
  poll: "[scheduler] 定期処理に失敗しました。DB接続を確認してください。次の周期で再試行します。",
  mcp_close:
    "MCPセッションを一覧から外しましたが終了に失敗しました。繰り返す場合は接続の状態を確認してください。",
  api: "サーバー操作に失敗し、internal_errorを返しました。繰り返す場合はDBとアプリの稼働状況を確認してください。",
  trpc: "tRPCの処理に失敗しました。同時刻のサーバー操作と稼働状況を確認してください。",
  request:
    "リクエスト処理に失敗しました。同時刻のアプリのログと稼働状況を確認してください。",
  validation:
    "リクエストの検証に失敗しました。呼び出し側の入力形式を確認してください。",
  passkey:
    "パスキーの自動作成を準備できませんでした。ログインは続行します。必要ならアカウント設定で追加してください。",
};

export function logFailure(
  operation: keyof typeof failures,
  id?: number,
): void {
  const target = Number.isSafeInteger(id) ? ` id=${id}` : "";
  const message = `operation=${operation}${target} ${failures[operation]}`;
  const time = formatLocalIso(new Date());
  if (operation === "passkey") console.warn(`${time} WARN ${message}`);
  else console.error(`${time} ERROR ${message}`);
}
