import { spawn } from "node:child_process";
import path from "node:path";

const app = path.resolve(import.meta.dirname, "..");
const repository = path.dirname(app);
const files = process.argv.slice(2);

function unitArgs() {
    const base = [
        "--import",
        "./scripts/test-compile-cache.mjs",
        "./node_modules/vitest/vitest.mjs",
    ];
    if (files.length === 0 || process.env.CI === "true") {
        return [...base, "run", "--reporter=verbose"];
    }

    const targets = [
        ...new Set(
            files.map((file) =>
                path
                    .relative(app, path.resolve(repository, file))
                    .split(path.sep)
                    .join("/"),
            ),
        ),
    ];
    const tests = targets.filter((file) =>
        /^(?:src\/.+\.test\.[jt]s|scripts\/.+\.test\.ts)$/.test(file),
    );
    const sources = targets.filter(
        (file) =>
            /^(?:src|scripts)\/.+\.(?:svelte|[cm]?[jt]sx?)$/.test(file) &&
            !tests.includes(file) &&
            file !== "src/test-setup.ts" &&
            !file.startsWith("src/test-stubs/") &&
            !/\.config\.[cm]?[jt]s$/.test(file),
    );
    if (sources.length > 0) {
        return [
            ...base,
            "related",
            "--run",
            "--reporter=verbose",
            ...tests,
            ...sources,
        ];
    }
    return tests.length > 0
        ? [...base, "run", "--reporter=verbose", ...tests]
        : undefined;
}

function run(args) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, args, {
            cwd: app,
            stdio: "inherit",
        });
        child.on("error", (error) => console.error(error.message));
        child.on("close", (code) => resolve(code ?? 1));
    });
}

const tasks = [
    run([
        "./node_modules/svelte-check/bin/svelte-check",
        "--tsconfig=../tsconfig.json",
        "--incremental",
    ]),
];
const args = unitArgs();
if (args) {
    tasks.push(run(args));
} else {
    console.log(
        "単体テストは実行しません。実行するには利用側のテストファイルを対象に加えてください。",
    );
}
process.exitCode = (await Promise.all(tasks)).find((code) => code !== 0) ?? 0;
