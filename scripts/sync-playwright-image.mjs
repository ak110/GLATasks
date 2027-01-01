import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const PLAYWRIGHT_IMAGE_PATTERN =
    /^([ \t]*image:[ \t]*mcr\.microsoft\.com\/playwright:v)(\d+\.\d+\.\d+)(-[^\s#]+)([ \t]*(?:#.*)?)$/gm;

export function readPlaywrightVersion(rootDir) {
    const packageJsonPath = path.join(rootDir, "app", "package.json");
    const pkg = JSON.parse(readFileSync(packageJsonPath, "utf8"));
    const spec = pkg?.devDependencies?.["@playwright/test"];
    if (typeof spec !== "string") {
        throw new Error(
            `${packageJsonPath} に devDependencies["@playwright/test"] が見つかりません`,
        );
    }
    const match = /^[~^]?(\d+\.\d+\.\d+)$/.exec(spec.trim());
    if (!match) {
        throw new Error(
            `app/package.json の @playwright/test バージョンを解釈できません: ${spec}`,
        );
    }
    return match[1];
}

export function syncPlaywrightImage(rootDir) {
    const version = readPlaywrightVersion(rootDir);
    const composePath = path.join(rootDir, "compose.yaml");
    const original = readFileSync(composePath, "utf8");
    const matches = [...original.matchAll(PLAYWRIGHT_IMAGE_PATTERN)];
    if (matches.length !== 1) {
        throw new Error(
            `${composePath} の mcr.microsoft.com/playwright イメージ行は1件である必要があります（検出: ${matches.length}件）`,
        );
    }
    const currentVersion = matches[0][2];
    if (currentVersion === version) {
        return { updated: false, previousVersion: currentVersion, version };
    }
    const updated = original.replace(
        PLAYWRIGHT_IMAGE_PATTERN,
        `$1${version}$3$4`,
    );
    writeFileSync(composePath, updated, "utf8");
    return { updated: true, previousVersion: currentVersion, version };
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
    const rootDir = process.argv[2]
        ? path.resolve(process.argv[2])
        : process.cwd();
    try {
        const result = syncPlaywrightImage(rootDir);
        if (result.updated) {
            console.log(
                `compose.yaml の Playwright イメージを更新しました: v${result.previousVersion} -> v${result.version}`,
            );
        }
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
    }
}
