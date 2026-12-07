/**
 * @fileoverview オフライン画面の配信エンドポイント
 *
 * 接続判定と検出契機の正本は connectivity-check.js に置き、?raw でインライン展開する。
 * Service Worker がオフライン時に追加のスクリプトを取得できないため、キャッシュ対象を増やさない。
 */

import connectivityCheckSource from "#lib/client/sse/connectivity-check.js?raw";
import faviconDataUrl from "../../../static/img/favicon-32.png?inline";

const HTML = `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="X-UA-Compatible" content="IE=edge" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />

    <title>GLATasks(オフライン)</title>
    <link rel="icon" href="${faviconDataUrl}" />

    <!-- inline the webpage's stylesheet -->
    <style>
      :root {
        --heading-color: #373fff;
      }

      body {
        font-family: helvetica, arial, sans-serif;
        margin: 2em;
      }

      h1 {
        font-style: italic;
        color: var(--heading-color);
      }

      button {
        display: block;
      }
    </style>
  </head>
  <body>
    <h1>You are offline</h1>

    <button type="button">⤾ Reload</button>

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
  return new Response(HTML, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
    },
  });
}
