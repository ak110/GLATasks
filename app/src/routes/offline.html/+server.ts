/**
 * @fileoverview オフライン画面の配信エンドポイント
 *
 * 接続の判定と、それを始めるきっかけを変える時は、`app/src/lib/client/sse/connectivity-check.js`を編集する。
 * このファイルが中身を`?raw`で読み込み、配信するHTMLの`<script>`に埋め込む。
 * Service Worker がオフライン時に追加のスクリプトを取得できないため、キャッシュ対象を増やさない。
 */

import connectivityCheckSource from "#lib/client/sse/connectivity-check.js?raw";
import faviconDataUrl from "../../../static/img/favicon-32.png?inline";

export const _OFFLINE_HTML = `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="X-UA-Compatible" content="IE=edge" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />

    <title>GLATasks(オフライン)</title>
    <link rel="icon" href="${faviconDataUrl}" />

    <script>
      // app.htmlと同じ判定で配色を選ぶ
      const theme = localStorage.getItem("theme");
      if (theme === "dark" || (!theme && matchMedia("(prefers-color-scheme:dark)").matches))
        document.documentElement.classList.add("dark");
    </script>

    <!-- 共通の部品を読み込めないため、CardPageとButtonの見た目をここに書き写す -->
    <style>
      :root {
        color-scheme: light;
        --page: #f9fafb;
        --card: #fff;
        --line: #e5e7eb;
        --text: #1f2937;
      }

      :root.dark {
        color-scheme: dark;
        --page: #111827;
        --card: #1f2937;
        --line: #374151;
        --text: #f3f4f6;
      }

      body {
        box-sizing: border-box;
        display: flex;
        min-height: 100vh;
        margin: 0;
        padding: 1rem;
        align-items: center;
        justify-content: center;
        background: var(--page);
        color: var(--text);
        font: 1rem/1.5 ui-sans-serif, system-ui, sans-serif;
      }

      main {
        box-sizing: border-box;
        width: 100%;
        max-width: 28rem;
        padding: 1rem;
        border: 1px solid var(--line);
        border-radius: 0.25rem;
        background: var(--card);
      }

      h1 {
        margin: 0 0 1.25rem;
        font-size: 1.25rem;
        font-weight: 700;
        line-height: 1.4;
      }

      p {
        margin: 0 0 1.5rem;
      }

      button {
        padding: 0.5rem 1.5rem;
        border: 1px solid transparent;
        border-radius: 0.25rem;
        background: #155dfc;
        color: #fff;
        font: inherit;
        cursor: pointer;
      }

      button:hover {
        background: #1447e6;
      }

      button:focus-visible {
        outline: 2px solid #2b7fff;
        outline-offset: 2px;
      }

      @media (width >= 40rem) {
        main {
          padding: 1.5rem;
        }
      }
    </style>
  </head>
  <body>
    <main>
      <h1>オフラインです</h1>
      <p>サーバーに接続できません。接続が戻ると、自動で元の画面を開きます。</p>
      <button type="button">再読み込み</button>
    </main>

    <!-- inline the webpage's javascript file -->
    <script type="module">
      ${connectivityCheckSource}

      // 健全か応答の横取り（認証画面など）を確認してから再読み込みし、通信断のままオフライン画面へ戻らないようにする。
      // 横取りの応答は通信エラーにならずService Workerがそのまま返すため、再読み込みで認証画面へ進み、この画面へは戻らない。
      // Service Workerは元のURLの応答としてこの画面を返すため、健全なら再読み込みで元の画面へ戻る。
      // この画面のURLを直接開いた場合は、再読み込みしても表示直後の判定で再び再読み込みを繰り返すため、トップ画面へ移る。
      startConnectivityTriggers(
        async () => {
          if ((await classifyHealth()) === "unreachable") return;
          if (globalThis.location.pathname === "/offline.html") globalThis.location.replace("/");
          else globalThis.location.reload();
        },
        { intervalMs: OFFLINE_POLL_INTERVAL_MS, immediate: true },
      );

      document.querySelector("button").addEventListener("click", () => {
        globalThis.location.reload();
      });
    </script>
  </body>
</html>`;

export function GET() {
  return new Response(_OFFLINE_HTML, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
    },
  });
}
