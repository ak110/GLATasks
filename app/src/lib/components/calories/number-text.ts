// pyfltr: allow-comment — 数値の入力欄を直すと、結び付けた値が文字列から数値（空ならnull）に変わる。比べる前に文字列へそろえる。
export function numberText(value: unknown): string {
  return String(value ?? "");
}
