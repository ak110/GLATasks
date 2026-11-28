import * as fs from "node:fs";
import { pathToFileURL } from "node:url";

export function collectFlakyCases(report) {
    if (
        typeof report !== "object" ||
        report === null ||
        !Array.isArray(report.suites)
    ) {
        throw new Error(
            "jsonレポーターの形式ではありません（suitesがありません）",
        );
    }
    const cases = [];
    const visit = (suite, titles) => {
        for (const spec of suite.specs ?? []) {
            for (const test of spec.tests ?? []) {
                if (test.status !== "flaky") continue;
                cases.push({
                    project: test.projectName ?? "",
                    location: `${spec.file}:${spec.line}`,
                    title: [...titles, spec.title].join(" › "),
                    attempts: (test.results ?? []).map((result) => ({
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
    return cases;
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

export function renderSummary(cases) {
    const lines = ["### 再試行で回復したE2Eのケース", "", `${cases.length}件`];
    if (cases.length === 0) return `${lines.join("\n")}\n`;
    lines.push(
        "",
        "| プロジェクト | 場所 | テスト | 試行 | 結果 | 所要 | 失敗の最初の1行 |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    );
    for (const flaky of cases) {
        for (const attempt of flaky.attempts) {
            lines.push(
                `| ${cell(flaky.project)} | ${cell(flaky.location)} | ${cell(flaky.title)} | ${attempt.retry} | ${cell(attempt.status)} | ${(attempt.durationMs / 1000).toFixed(1)}秒 | ${cell(attempt.error)} |`,
            );
        }
    }
    return `${lines.join("\n")}\n`;
}

export function renderAnnotations(cases) {
    return cases.map((flaky) => {
        const failed = flaky.attempts
            .filter((attempt) => attempt.status !== "passed")
            .map((attempt) => attempt.retry)
            .join(", ");
        return `::warning title=再試行で回復したE2E::[${flaky.project}] ${flaky.location} ${flaky.title}（失敗した試行: ${failed}）`;
    });
}

export function summarize({ reportPath, e2eOutcome }) {
    let cases;
    try {
        cases = collectFlakyCases(
            JSON.parse(fs.readFileSync(reportPath, "utf8")),
        );
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return {
            exitCode: e2eOutcome === "success" ? 1 : 0,
            summary: `### 再試行で回復したE2Eのケース\n\n結果ファイル（${reportPath}）を読めないため要約を作れませんでした: ${reason}\n`,
            annotations: [],
            flakyCount: undefined,
        };
    }
    return {
        exitCode: 0,
        summary: renderSummary(cases),
        annotations: renderAnnotations(cases),
        flakyCount: cases.length,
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
    const outputPath = process.env.GITHUB_OUTPUT;
    if (outputPath && result.flakyCount !== undefined) {
        fs.appendFileSync(outputPath, `flaky_count=${result.flakyCount}\n`);
    }
    if (result.exitCode !== 0) console.error(result.summary);
    process.exit(result.exitCode);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
