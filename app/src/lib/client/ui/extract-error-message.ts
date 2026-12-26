import { failedOperationOf } from "#lib/client/failed-operation.ts";

const FALLBACK_MESSAGE =
  "エラーが発生しました。ページを再読み込みしてから操作をやり直してください";

const NETWORK_FAILURE = "通信に失敗しました";
const CHECK_CHANGES = "反映されたかを確かめてから操作をやり直してください";
const CHECK_CONNECTION =
  "通信状況を確かめてから、操作をやり直すか画面を開き直してください";

// pyfltr: allow-comment — 中継の502など、JSONでない応答はtRPCが解析の失敗（SyntaxError）として返す。サーバーの処理の成否が分からないため、通信の失敗として扱う。
export function isNetworkError(error: unknown): boolean {
  return (
    error instanceof TypeError ||
    (error instanceof Error &&
      (error.cause instanceof TypeError || error.cause instanceof SyntaxError))
  );
}

function nextStepAfterNetworkFailure(error: unknown): string {
  return failedOperationOf(error)?.changesData === false
    ? CHECK_CONNECTION
    : CHECK_CHANGES;
}

export function extractErrorMessage(
  error: unknown,
  networkNextStep = nextStepAfterNetworkFailure(error),
): string {
  if (!(error instanceof Error)) return FALLBACK_MESSAGE;
  if (isNetworkError(error)) return `${NETWORK_FAILURE}。${networkNextStep}`;

  if (
    "data" in error &&
    typeof error.data === "object" &&
    error.data !== null &&
    "validationIssues" in error.data
  ) {
    const issues = error.data.validationIssues;
    if (Array.isArray(issues)) {
      const issue: unknown = issues[0];
      if (
        typeof issue === "object" &&
        issue !== null &&
        "message" in issue &&
        typeof issue.message === "string"
      )
        return issue.message;
    }
  }

  return error.message || FALLBACK_MESSAGE;
}

// pyfltr: allow-comment — 通知は操作した場所と離れて出るため、どの操作の失敗かを先頭に付ける。
export function describeFailedOperation(error: unknown): string {
  const operation = failedOperationOf(error);
  const message = extractErrorMessage(error);
  return operation ? `${operation.name}: ${message}` : message;
}

// pyfltr: allow-comment — 後ろに次の操作を続ける文面のため、文末の句点を付けずに原因だけを返す。
export function describeErrorCause(error: unknown): string {
  if (typeof error === "string") return error;
  if (isNetworkError(error)) return NETWORK_FAILURE;
  return extractErrorMessage(error).replace(/。$/, "");
}
