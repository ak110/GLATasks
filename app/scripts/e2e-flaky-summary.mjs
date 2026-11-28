import * as fs from "node:fs";
import { pathToFileURL } from "node:url";

export function analyzeReport(report) {
    if (
        typeof report !== "object" ||
        report === null ||
        !Array.isArray(report.suites)
    ) {
        throw new Error(
            "jsonレポーターの形式ではありません（suitesがありません）",
        );
    }
    const flaky = [];
    let unexpected = 0;
    let interrupted = false;
    const visit = (suite, titles) => {
        for (const spec of suite.specs ?? []) {
            for (const test of spec.tests ?? []) {
                const results = test.results ?? [];
                if (results.some((result) => result.status === "interrupted")) {
                    interrupted = true;
                }
                if (test.status === "unexpected") unexpected++;
                if (test.status !== "flaky") continue;
                flaky.push({
                    project: test.projectName ?? "",
                    location: `${spec.file}:${spec.line}`,
                    title: [...titles, spec.title].join(" › "),
                    attempts: results.map((result) => ({
                        retry: result.retry,
                        status: result.status,
                        durationMs: result.duration,
                        error: firstLine(
                            result.error?.message ??
                                result.errors?.[0]?.message,
                        ),
                    })),
                });
            }
        }
        for (const child of suite.suites ?? []) {
            visit(child, [...titles, child.title]);
        }
    };
    for (const fileSuite of report.suites) visit(fileSuite, []);
    return {
        flaky,
        unexpected,
        interrupted,
        errors: Array.isArray(report.errors) ? report.errors.length : 0,
    };
}

const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

function firstLine(message) {
    if (typeof message !== "string") return "";
    const plain = message.replace(ANSI_ESCAPE, "");
    return (
        plain
            .split("\n")
            .find((line) => line.trim() !== "")
            ?.trim() ?? ""
    );
}

function cell(value) {
    return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}

const HEADING = "### 再試行で回復したE2Eのケース";

export function renderSummary({ flaky, unexpected, interrupted, errors }) {
    const lines = [
        HEADING,
        "",
        `- 再試行で回復したケース: ${flaky.length}件`,
        `- 再試行しても通らなかったケース: ${unexpected}件`,
        `- 中断された試行: ${interrupted ? "あり" : "なし"}`,
        `- テストに属さないエラー: ${errors > 0 ? `あり（${errors}件）` : "なし"}`,
    ];
    if (flaky.length > 0) {
        lines.push(
            "",
            "| プロジェクト | 場所 | テスト | 試行 | 結果 | 所要 | 失敗の最初の1行 |",
            "| --- | --- | --- | --- | --- | --- | --- |",
        );
        for (const flakyCase of flaky) {
            for (const attempt of flakyCase.attempts) {
                lines.push(
                    `| ${cell(flakyCase.project)} | ${cell(flakyCase.location)} | ${cell(flakyCase.title)} | ${attempt.retry} | ${cell(attempt.status)} | ${(attempt.durationMs / 1000).toFixed(1)}秒 | ${cell(attempt.error)} |`,
                );
            }
        }
    }
    return `${lines.join("\n")}\n`;
}

export function renderAnnotations(flaky) {
    return flaky.map((flakyCase) => {
        const failed = flakyCase.attempts
            .filter((attempt) => attempt.status !== "passed")
            .map((attempt) => attempt.retry)
            .join(", ");
        return `::error title=再試行で回復したE2E::[${flakyCase.project}] ${flakyCase.location} ${flakyCase.title}（失敗した試行: ${failed}）`;
    });
}

export function summarize({ reportPath, e2eOutcome }) {
    let analysis;
    try {
        analysis = analyzeReport(
            JSON.parse(fs.readFileSync(reportPath, "utf8")),
        );
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return {
            exitCode: e2eOutcome === "success" ? 1 : 0,
            summary: `${HEADING}\n\n結果ファイル（${reportPath}）を読めないため要約を作れませんでした: ${reason}\n`,
            annotations: [],
        };
    }
    return {
        exitCode: 0,
        summary: renderSummary(analysis),
        annotations: renderAnnotations(analysis.flaky),
    };
}

function main() {
    const [reportPath, e2eOutcome = ""] = process.argv.slice(2);
    if (!reportPath) {
        console.error(
            "使い方: node scripts/e2e-flaky-summary.mjs <jsonレポーターの結果> [Run e2e testのoutcome]",
        );
        process.exit(2);
    }
    const result = summarize({ reportPath, e2eOutcome });
    const summaryPath = process.env.GITHUB_STEP_SUMMARY;
    if (summaryPath) fs.appendFileSync(summaryPath, result.summary);
    else process.stdout.write(result.summary);
    for (const annotation of result.annotations) console.log(annotation);
    if (result.exitCode !== 0) console.error(result.summary);
    process.exit(result.exitCode);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
