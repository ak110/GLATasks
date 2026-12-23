/** 複数行の入力欄から送信するキー（Ctrl+Enter、macOSではCmd+Enter）かを判定する。 */
export function isSubmitKey(event: KeyboardEvent): boolean {
  return (
    event.key === "Enter" &&
    (event.ctrlKey || event.metaKey) &&
    !event.isComposing
  );
}
