import { createHash } from "node:crypto";
import { _OFFLINE_HTML } from "../offline.html/+server.ts";

// pyfltr: allow-comment — 画面の内容が変わるとこのスクリプトも変わり、端末に残る古いオフライン画面が入れ替わる。
const OFFLINE_VERSION = createHash("sha256")
  .update(_OFFLINE_HTML)
  .digest("hex")
  .slice(0, 16);

const SW_SCRIPT = `\
const CACHE_NAME = "offline-${OFFLINE_VERSION}";
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.add(new Request(OFFLINE_URL, { cache: "reload" }));
    })(),
  );
  globalThis.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      if ("navigationPreload" in globalThis.registration) {
        await globalThis.registration.navigationPreload.enable();
      }
      // 旧バージョンの offline キャッシュを削除する
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)),
      );
    })(),
  );
  globalThis.clients.claim();
});

self.addEventListener("fetch", (event) => {
  // /healthcheck のナビゲーション（認証画面を開く別ウィンドウ、自動通過を試す非表示iframe）は横取りしない。
  // 通信が遮断された状態でオフライン画面へ置き換えると、ブラウザーや認証画面の案内が表示されなくなるためである。
  if (new URL(event.request.url).pathname === "/healthcheck") return;
  if (event.request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const preloadResponse = await event.preloadResponse;
          if (preloadResponse) {
            return preloadResponse;
          }
          return await fetch(event.request);
        } catch {
          console.warn("[ServiceWorker] 通信に失敗したためオフライン画面を表示します。接続の回復を待ってください。");
          const cache = await caches.open(CACHE_NAME);
          return await cache.match(OFFLINE_URL);
        }
      })(),
    );
  }
});
`;

export function GET() {
  return new Response(SW_SCRIPT, {
    headers: {
      "Content-Type": "application/javascript",
      "Cache-Control": "no-cache",
    },
  });
}
