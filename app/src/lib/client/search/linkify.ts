import { textUrls } from "#lib/text-urls.ts";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function linkify(text: string): string {
  const parts: string[] = [];
  let lastIndex = 0;

  for (const { url, start } of textUrls(text)) {
    const end = start + url.length;

    if (start > lastIndex) {
      parts.push(escapeHtml(text.slice(lastIndex, start)));
    }

    parts.push(
      `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="text-primary underline">${escapeHtml(url)}</a>`,
    );

    lastIndex = end;
  }

  if (lastIndex < text.length) {
    parts.push(escapeHtml(text.slice(lastIndex)));
  }

  return parts.join("");
}
