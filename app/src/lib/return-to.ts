// pyfltr: allow-comment — URLの解釈はタブと改行を捨て、バックスラッシュを`/`と読むため、これらを含む値も別サイトを指しうる。
export function safeReturnTo(value: string | null): string {
  if (!value) return "/";
  if (!value.startsWith("/") || value.startsWith("//")) return "/";
  if (
    value.includes("\\") ||
    Array.from(value).some(
      (character) =>
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  )
    return "/";
  return value;
}
