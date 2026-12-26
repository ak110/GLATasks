const FALLBACK_MESSAGE =
  "エラーが発生しました。ページを再読み込みしてから操作をやり直してください";

const NETWORK_MESSAGE =
  "通信に失敗しました。反映されたかを確かめてから操作をやり直してください";

export function isNetworkError(error: unknown): boolean {
  return (
    error instanceof TypeError ||
    (error instanceof Error && error.cause instanceof TypeError)
  );
}

export function extractErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) return FALLBACK_MESSAGE;
  if (isNetworkError(error)) return NETWORK_MESSAGE;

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

// pyfltr: allow-comment — 後ろに次の操作を続ける文面のため、文末の句点を付けずに原因だけを返す。
export function describeErrorCause(error: unknown): string {
  if (typeof error === "string") return error;
  if (isNetworkError(error)) return "通信に失敗しました";
  return extractErrorMessage(error).replace(/。$/, "");
}
