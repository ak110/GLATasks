import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const run = (file: string, context: object) =>
  runInNewContext(
    readFileSync(
      new URL(`../../../chrome_extension/${file}`, import.meta.url),
      "utf-8",
    ),
    { encodeURIComponent, ...context },
  );

// pyfltr: allow-comment — 拡張のスクリプトは本番の住所へ送るため、試験のサーバーで開くパスだけを返す。
const pathOf = (url: string) => {
  const { pathname, search } = new URL(url);
  return pathname + search;
};

export function contextMenuPath(
  info: { linkUrl?: string; selectionText?: string },
  tab: { title?: string; url?: string },
): string {
  let click: ((info: object, tab: object) => void) | undefined;
  let opened = "";
  run("background.js", {
    chrome: {
      runtime: { onInstalled: { addListener: () => undefined } },
      contextMenus: {
        onClicked: {
          addListener: (listener: typeof click) => (click = listener),
        },
      },
      tabs: { create: ({ url }: { url: string }) => (opened = url) },
    },
  });
  click?.({ menuItemId: "saveToGLATasks", ...info }, tab);
  return pathOf(opened);
}

export async function popupPath(tab: {
  title?: string;
  url?: string;
}): Promise<string> {
  let load: (() => Promise<void>) | undefined;
  const contentFrame = { src: "" };
  run("popup.js", {
    chrome: { tabs: { query: async () => [tab] } },
    document: {
      addEventListener: (_type: string, listener: typeof load) =>
        (load = listener),
      querySelector: () => contentFrame,
    },
  });
  await load?.();
  return pathOf(contentFrame.src);
}
