import * as fs from "node:fs";
import { pathToFileURL } from "node:url";

function requireArray(value, where) {
    if (!Array.isArray(value)) {
        throw new Error(
            `jsonレポーターの形式ではありません（${where}が配列ではありません）`,
        );
    }
    return value;
}

function requireObject(value, where) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error(
            `jsonレポーターの形式ではありません（${where}がありません）`,
        );
    }
    return value;
}

function requireOneOf(value, allowed, where) {
    if (!allowed.includes(value)) {
        throw new Error(
            `jsonレポーターの形式ではありません（${where}が${allowed.join("・")}のいずれでもありません）`,
        );
    }
    return value;
}

const TEST_STATUSES = ["expected", "unexpected", "flaky", "skipped"];
const RESULT_STATUSES = [
    "passed",
    "failed",
    "timedOut",
    "skipped",
    "interrupted",
];

function requireType(value, type, where) {
    if (typeof value !== type) {
        throw new Error(
            `jsonレポーターの形式ではありません（${where}がありません）`,
        );
    }
    return value;
}

export function analyzeReport(report) {
    requireObject(report, "結果の全体");
    const suites = requireArray(report.suites, "suites");
    const errors = requireArray(report.errors, "errors");
    const flaky = [];
    let unexpected = 0;
    let interrupted = false;
    const visit = (suite, titles, where) => {
        requireObject(suite, where);
        for (const [specIndex, spec] of requireArray(
            suite.specs,
            `${where}.specs`,
        ).entries()) {
            const specWhere = `${where}.specs[${specIndex}]`;
            requireObject(spec, specWhere);
            const file = requireType(spec.file, "string", `${specWhere}.file`);
            const line = requireType(spec.line, "number", `${specWhere}.line`);
            const specTitle = requireType(
                spec.title,
                "string",
                `${specWhere}.title`,
            );
            for (const [testIndex, test] of requireArray(
                spec.tests,
                `${specWhere}.tests`,
            ).entries()) {
                const testWhere = `${specWhere}.tests[${testIndex}]`;
                requireObject(test, testWhere);
                const status = requireOneOf(
                    test.status,
                    TEST_STATUSES,
                    `${testWhere}.status`,
                );
                const project = requireType(
                    test.projectName,
                    "string",
                    `${testWhere}.projectName`,
                );
                const results = requireArray(
                    test.results,
                    `${testWhere}.results`,
                ).map((result, resultIndex) => {
                    const resultWhere = `${testWhere}.results[${resultIndex}]`;
                    requireObject(result, resultWhere);
                    return {
                        retry: requireType(
                            result.retry,
                            "number",
                            `${resultWhere}.retry`,
                        ),
                        status: requireOneOf(
                            result.status,
                            RESULT_STATUSES,
                            `${resultWhere}.status`,
                        ),
                        durationMs: requireType(
                            result.duration,
                            "number",
                            `${resultWhere}.duration`,
                        ),
                        error: firstLine(
                            result.error?.message ??
                                result.errors?.[0]?.message,
                        ),
                    };
                });
                if (results.some((result) => result.status === "interrupted")) {
                    interrupted = true;
                }
                if (status === "unexpected") unexpected++;
                if (status !== "flaky") continue;
                if (results.length < 2) {
                    throw new Error(
                        `jsonレポーターの形式ではありません（${testWhere}は回復したケースですが試行が${results.length}件です）`,
                    );
                }
                flaky.push({
                    project,
                    location: `${file}:${line}`,
                    title: [...titles, specTitle].join(" › "),
                    attempts: results,
                });
            }
        }
        if (suite.suites === undefined) return;
        for (const [childIndex, child] of requireArray(
            suite.suites,
            `${where}.suites`,
        ).entries()) {
            const childWhere = `${where}.suites[${childIndex}]`;
            requireObject(child, childWhere);
            visit(
                child,
                [
                    ...titles,
                    requireType(child.title, "string", `${childWhere}.title`),
                ],
                childWhere,
            );
        }
    };
    for (const [index, fileSuite] of suites.entries()) {
        visit(fileSuite, [], `suites[${index}]`);
    }
    return { flaky, unexpected, interrupted, errors: errors.length };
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
            summary: `${HEADING}\n\n結果ファイル（${reportPath}）を読み取れないため要約を作れませんでした: ${reason}\n\n各ケースの試行の結果は、このジョブの「Run e2e test」のログで確かめてください。\n`,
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
