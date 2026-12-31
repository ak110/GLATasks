import { defineConfig, devices } from "@playwright/test";
import * as path from "node:path";

const storageState = path.resolve(
  import.meta.dirname,
  "..",
  process.env.E2E_STORAGE_STATE || "app/tests/.auth/user.json",
);

const shard = process.env.E2E_SHARD || undefined;
const shards = ["1/4", "2/4", "3/4", "4/4"];
if (shard !== undefined && !shards.includes(shard)) {
  throw new Error(
    `不明な E2E_SHARD: ${JSON.stringify(shard)}。${shards.join("、")}のいずれかを指定してください。未指定の場合は全件を実行します。`,
  );
}

// pyfltr: allow-comment — 所要の長いファイルだけを1番目から3番目に置く。ここにないファイルは、新しく足したものも含めて4番目で動く。
const longFileShards: Record<string, "1/4" | "2/4" | "3/4"> = {
  calories: "1/4",
  drafts: "1/4",
  lists: "1/4",
  search: "1/4",
  share: "1/4",
  "list-sync-recovery": "2/4",
  passkey: "2/4",
  "task-optimistic": "2/4",
  "task-scroll": "2/4",
  timers: "2/4",
  translate: "2/4",
  attachment: "3/4",
  auth: "3/4",
  "narrow-layout": "3/4",
  "notification-dialog": "3/4",
  offline: "3/4",
  "offline-edit": "3/4",
  "page-scroll": "3/4",
  "query-error-notifications": "3/4",
};

function filePattern(names: string[]): string {
  return String.raw`[/\\](?:${names.join("|")})\.test\.ts$`;
}

const longFiles = Object.keys(longFileShards);
const shardIgnore =
  shard === undefined
    ? []
    : shard === "4/4"
      ? [new RegExp(filePattern(longFiles))]
      : [
          new RegExp(
            `^(?!.*${filePattern(longFiles.filter((name) => longFileShards[name] === shard))})`,
          ),
        ];

export default defineConfig({
  testDir: "./tests",
  outputDir: path.resolve(
    import.meta.dirname,
    "..",
    process.env.E2E_OUTPUT_DIR || "test-results",
  ),
  fullyParallel: false,
  retries: process.env.CI ? 2 : 0,
  failOnFlakyTests: !!process.env.CI,
  workers: 1,
  reporter: process.env.CI
    ? [
        ["list"],
        [
          "json",
          {
            outputFile: path.resolve(
              import.meta.dirname,
              "..",
              "playwright-report",
              "results.json",
            ),
          },
        ],
      ]
    : "list",
  globalSetup: "./tests/global-setup.ts",
  use: {
    baseURL: process.env.BASE_URL ?? "https://localhost:38180",
    ignoreHTTPSErrors: true,
    // pyfltr: allow-comment — 既定は上限なしのため、test.setTimeoutで試験を延ばすと、見つからない部品の操作も延ばした上限まで止まる。
    actionTimeout: 30_000,
    trace: "retain-on-failure",
    video: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      testIgnore: [/\.mobile\.test\.ts$/, ...shardIgnore],
      use: {
        ...devices["Desktop Chrome"],
        storageState,
      },
    },
    {
      name: "mobile-chrome",
      // モバイルブレークポイントの回帰検知用にビューポートだけを Pixel 5 サイズへ
      // 縮小した Desktop Chrome を使う。
      // 完全なモバイル端末のエミュレーション（`devices["Pixel 5"]`）下では Playwright の
      // マウス入力で setPointerCapture を伴う Pointer Events の自動駆動が
      // 安定しないため、入力経路は Desktop と同じものにそろえる。
      // 実タッチ入力での動作確認は Chrome DevTools のデバイスエミュレーション
      // 等で手動検証する想定。
      testMatch: /\.mobile\.test\.ts$/,
      testIgnore: shardIgnore,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 393, height: 851 },
        storageState,
      },
    },
  ],
});
