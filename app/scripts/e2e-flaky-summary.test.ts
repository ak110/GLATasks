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

type TestCase = { title: string; status: string; results: unknown[] };

const report = (tests: TestCase[], errors: unknown[] = []) => ({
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
  errors,
});

const passed: TestCase = {
  title: "成功",
  status: "expected",
  results: [result(0, "passed", 1200)],
};
const recovered: TestCase = {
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
};
const failing: TestCase = {
  title: "本物の失敗",
  status: "unexpected",
  results: [
    result(0, "failed", 1000, "a"),
    result(1, "failed", 1000, "b"),
    result(2, "failed", 1000, "c"),
  ],
};
const interrupted: TestCase = {
  title: "中断",
  status: "skipped",
  results: [result(0, "interrupted", 500)],
};

const RECOVERED_ROWS = [
  "| chromium | offline.test.ts:11 | 入力中の応答の横取り › 回復 | 0 | failed | 6.5秒 | Error: expect(locator).toBeVisible() failed |",
  "| chromium | offline.test.ts:11 | 入力中の応答の横取り › 回復 | 1 | passed | 2.1秒 |  |",
];
const RECOVERED_ANNOTATION =
  "::error title=再試行で回復したE2E::[chromium] offline.test.ts:11 入力中の応答の横取り › 回復（失敗した試行: 0）";

function expectedSummary(counts: {
  recovered: number;
  failing: number;
  interrupted: boolean;
  errors: number;
}) {
  return [
    "### 再試行で回復したE2Eのケース",
    "",
    `- 再試行で回復したケース: ${counts.recovered}件`,
    `- 再試行しても通らなかったケース: ${counts.failing}件`,
    `- 中断された試行: ${counts.interrupted ? "あり" : "なし"}`,
    `- テストに属さないエラー: ${counts.errors > 0 ? `あり（${counts.errors}件）` : "なし"}`,
    ...(counts.recovered > 0
      ? [
          "",
          "| プロジェクト | 場所 | テスト | 試行 | 結果 | 所要 | 失敗の最初の1行 |",
          "| --- | --- | --- | --- | --- | --- | --- |",
          ...RECOVERED_ROWS,
        ]
      : []),
    "",
  ].join("\n");
}

const WORKER_ERROR = { message: "Error: worker process exited unexpectedly" };

it.each([
  {
    label: "全件成功",
    tests: [passed],
    errors: [],
    counts: { recovered: 0, failing: 0, interrupted: false, errors: 0 },
  },
  {
    label: "回復したケースだけ",
    tests: [passed, recovered],
    errors: [],
    counts: { recovered: 1, failing: 0, interrupted: false, errors: 0 },
  },
  {
    label: "回復したケースが無く通らなかったケースだけ",
    tests: [passed, failing],
    errors: [],
    counts: { recovered: 0, failing: 1, interrupted: false, errors: 0 },
  },
  {
    label: "回復したケースと通らなかったケースの混在",
    tests: [failing, recovered],
    errors: [],
    counts: { recovered: 1, failing: 1, interrupted: false, errors: 0 },
  },
  {
    label: "回復したケースと中断された試行の混在",
    tests: [interrupted, recovered],
    errors: [],
    counts: { recovered: 1, failing: 0, interrupted: true, errors: 0 },
  },
  {
    label: "回復したケースとテストに属さないエラーの混在",
    tests: [passed, recovered],
    errors: [WORKER_ERROR],
    counts: { recovered: 1, failing: 0, interrupted: false, errors: 1 },
  },
])(
  "$label: 件数と異常を全て並べ、回復したケースを表と::errorの注記にする",
  ({ tests, errors, counts }) => {
    const reportPath = writeReport(report(tests, errors));

    for (const outcome of ["success", "failure"]) {
      const summary = summarize({ reportPath, e2eOutcome: outcome });

      expect(summary.exitCode).toBe(0);
      expect(summary.summary).toBe(expectedSummary(counts));
      expect(summary.annotations).toEqual(
        counts.recovered > 0 ? [RECOVERED_ANNOTATION] : [],
      );
    }
  },
);

it("テストが1件も無い結果は、形の欠落と区別して0件にする", () => {
  const reportPath = writeReport({ suites: [], errors: [] });

  const summary = summarize({ reportPath, e2eOutcome: "success" });

  expect(summary.exitCode).toBe(0);
  expect(summary.summary).toBe(
    expectedSummary({
      recovered: 0,
      failing: 0,
      interrupted: false,
      errors: 0,
    }),
  );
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
  ["suiteの中身が欠けている", () => writeReport({ suites: [{}], errors: [] })],
  ["テストに属さないエラーの一覧が無い", () => writeReport({ suites: [] })],
  [
    "specにテストの一覧が無い",
    () =>
      writeReport({
        suites: [{ title: "a", specs: [{ title: "b" }] }],
        errors: [],
      }),
  ],
  [
    "回復したケースの試行に番号が無い",
    () => {
      const broken = report([recovered]);
      delete (
        broken.suites[0].suites[0].specs[0].tests[0].results[0] as {
          retry?: number;
        }
      ).retry;
      return writeReport(broken);
    },
  ],
  [
    "テストの結果区分が未知の値",
    () => writeReport(report([{ ...passed, status: "unknown" }])),
  ],
  [
    "試行の状態が未知の値",
    () =>
      writeReport(
        report([
          {
            ...recovered,
            results: [result(0, "broken", 100), result(1, "passed", 100)],
          },
        ]),
      ),
  ],
  [
    "specにファイル名が無い",
    () => {
      const broken = report([recovered]);
      delete (broken.suites[0].suites[0].specs[0] as { file?: string }).file;
      return writeReport(broken);
    },
  ],
  [
    "回復したケースの試行が1件しかない",
    () =>
      writeReport(
        report([{ ...recovered, results: [result(0, "passed", 100)] }]),
      ),
  ],
])(
  "%sときは件数を書かず、E2Eが成功していれば失敗の終了コードにする",
  (_label, makePath) => {
    const reportPath = makePath();

    const afterSuccess = summarize({ reportPath, e2eOutcome: "success" });
    const afterFailure = summarize({ reportPath, e2eOutcome: "failure" });

    expect(afterSuccess.exitCode).toBe(1);
    expect(afterFailure.exitCode).toBe(0);
    for (const summary of [afterSuccess, afterFailure]) {
      expect(summary.summary).toContain("要約を作れませんでした");
      expect(summary.summary).toContain("「Run e2e test」のログ");
      expect(summary.summary).not.toContain("再試行で回復したケース:");
      expect(summary.summary).not.toContain("再試行しても通らなかったケース:");
      expect(summary.annotations).toEqual([]);
    }
  },
);
