export const COPY_FAILED = "コピーできませんでした";
export const COPY_FAILED_MESSAGE = `${COPY_FAILED}。もう一度お試しください`;

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
