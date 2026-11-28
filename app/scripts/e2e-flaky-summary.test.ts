import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { summarize } from "./e2e-flaky-summary.mjs";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-flaky-summary-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function writeReport(report: unknown) {
  const file = path.join(dir, "results.json");
  fs.writeFileSync(file, JSON.stringify(report));
  return file;
}

function result(
  retry: number,
  status: string,
  duration: number,
  message?: string,
) {
  return {
    retry,
    status,
    duration,
    ...(message === undefined ? {} : { error: { message } }),
  };
}

const report = (
  tests: { title: string; status: string; results: unknown[] }[],
) => ({
  suites: [
    {
      title: "offline.test.ts",
      file: "offline.test.ts",
      specs: [],
      suites: [
        {
          title: "入力中の応答の横取り",
          file: "offline.test.ts",
          specs: tests.map((test, index) => ({
            title: test.title,
            file: "offline.test.ts",
            line: 10 + index,
            tests: [
              {
                projectName: "chromium",
                status: test.status,
                results: test.results,
              },
            ],
          })),
        },
      ],
    },
  ],
});

it("回復したケースが無い時は0件と書き、注記を出さない", () => {
  const reportPath = writeReport(
    report([
      {
        title: "成功",
        status: "expected",
        results: [result(0, "passed", 1200)],
      },
    ]),
  );

  const summary = summarize({ reportPath, e2eOutcome: "success" });

  expect(summary.exitCode).toBe(0);
  expect(summary.flakyCount).toBe(0);
  expect(summary.summary).toContain("0件");
  expect(summary.summary).not.toContain("| プロジェクト |");
  expect(summary.annotations).toEqual([]);
});

it("回復したケースは試行ごとの番号・所要・失敗の最初の1行を表にし、注記を出す", () => {
  const reportPath = writeReport(
    report([
      {
        title: "回復",
        status: "flaky",
        results: [
          result(
            0,
            "failed",
            6500,
            "\u001b[31mError: expect(locator).toBeVisible() failed\u001b[39m\n\nLocator: x",
          ),
          result(1, "passed", 2100),
        ],
      },
    ]),
  );

  const summary = summarize({ reportPath, e2eOutcome: "success" });

  expect(summary.exitCode).toBe(0);
  expect(summary.flakyCount).toBe(1);
  expect(summary.summary).toContain("1件");
  expect(summary.summary).toContain(
    "| chromium | offline.test.ts:10 | 入力中の応答の横取り › 回復 | 0 | failed | 6.5秒 | Error: expect(locator).toBeVisible() failed |",
  );
  expect(summary.summary).toContain(
    "| chromium | offline.test.ts:10 | 入力中の応答の横取り › 回復 | 1 | passed | 2.1秒 |  |",
  );
  expect(summary.annotations).toEqual([
    "::warning title=再試行で回復したE2E::[chromium] offline.test.ts:10 入力中の応答の横取り › 回復（失敗した試行: 0）",
  ]);
});

it("本物の失敗と混在しても、回復したケースだけを数える", () => {
  const reportPath = writeReport(
    report([
      {
        title: "本物の失敗",
        status: "unexpected",
        results: [
          result(0, "failed", 1000, "a"),
          result(1, "failed", 1000, "b"),
          result(2, "failed", 1000, "c"),
        ],
      },
      {
        title: "2回目で回復",
        status: "flaky",
        results: [
          result(0, "timedOut", 30000, "Test timeout"),
          result(1, "failed", 900, "x"),
          result(2, "passed", 800),
        ],
      },
    ]),
  );

  const summary = summarize({ reportPath, e2eOutcome: "failure" });

  expect(summary.exitCode).toBe(0);
  expect(summary.flakyCount).toBe(1);
  expect(summary.summary).not.toContain("本物の失敗");
  expect(summary.annotations).toEqual([
    "::warning title=再試行で回復したE2E::[chromium] offline.test.ts:11 入力中の応答の横取り › 2回目で回復（失敗した試行: 0, 1）",
  ]);
});

it.each([
  ["ファイルが無い", () => path.join(dir, "missing.json")],
  [
    "JSONとして解析できない",
    () => {
      const file = path.join(dir, "broken.json");
      fs.writeFileSync(file, "{");
      return file;
    },
  ],
  ["jsonレポーターの形式でない", () => writeReport({ stats: {} })],
])(
  "%sときは、E2Eが成功していれば失敗の終了コードにし、要約に書く",
  (_label, makePath) => {
    const reportPath = makePath();

    const afterSuccess = summarize({ reportPath, e2eOutcome: "success" });
    const afterFailure = summarize({ reportPath, e2eOutcome: "failure" });

    expect(afterSuccess.exitCode).toBe(1);
    expect(afterSuccess.flakyCount).toBeUndefined();
    expect(afterSuccess.summary).toContain("要約を作れませんでした");
    expect(afterFailure.exitCode).toBe(0);
    expect(afterFailure.summary).toContain("要約を作れませんでした");
  },
);
