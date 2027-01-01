import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  readPlaywrightVersion,
  syncPlaywrightImage,
} from "../../scripts/sync-playwright-image.mjs";

const repoRoot = path.resolve(import.meta.dirname, "../..");
const scriptPath = path.join(repoRoot, "scripts", "sync-playwright-image.mjs");
const tempDirs: string[] = [];

function makeFixture(packageSpec: string, composeBody: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), "sync-playwright-image-"));
  tempDirs.push(dir);
  mkdirSync(path.join(dir, "app"), { recursive: true });
  writeFileSync(
    path.join(dir, "app", "package.json"),
    JSON.stringify({ devDependencies: { "@playwright/test": packageSpec } }),
    "utf8",
  );
  writeFileSync(path.join(dir, "compose.yaml"), composeBody, "utf8");
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("sync-playwright-image", () => {
  it("旧タグを app/package.json の @playwright/test バージョンへ更新する", () => {
    const dir = makeFixture(
      "1.66.1",
      "services:\n  playwright:\n    image: mcr.microsoft.com/playwright:v1.65.2-noble\n",
    );

    const result = syncPlaywrightImage(dir);

    expect(result).toEqual({
      updated: true,
      previousVersion: "1.65.2",
      version: "1.66.1",
    });
    expect(readFileSync(path.join(dir, "compose.yaml"), "utf8")).toBe(
      "services:\n  playwright:\n    image: mcr.microsoft.com/playwright:v1.66.1-noble\n",
    );
  });

  it("既に一致している場合は compose.yaml を書き換えない", () => {
    const original =
      "services:\n  playwright:\n    image: mcr.microsoft.com/playwright:v1.66.1-noble\n";
    const dir = makeFixture("^1.66.1", original);

    const result = syncPlaywrightImage(dir);

    expect(result).toEqual({
      updated: false,
      previousVersion: "1.66.1",
      version: "1.66.1",
    });
    expect(readFileSync(path.join(dir, "compose.yaml"), "utf8")).toBe(original);
  });

  it("置換対象のタグが見つからない時はCLIが非0で終了する", () => {
    const dir = makeFixture(
      "1.66.1",
      "services:\n  playwright:\n    image: node:lts\n",
    );

    const result = spawnSync(process.execPath, [scriptPath, dir], {
      encoding: "utf8",
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("検出: 0件");
  });

  it("置換対象のタグが複数ある時はエラーになる", () => {
    const dir = makeFixture(
      "1.66.1",
      [
        "services:",
        "  playwright:",
        "    image: mcr.microsoft.com/playwright:v1.65.2-noble",
        "  other:",
        "    image: mcr.microsoft.com/playwright:v1.65.2-noble",
      ].join("\n"),
    );

    expect(() => syncPlaywrightImage(dir)).toThrow("検出: 2件");
  });

  it("現在のリポジトリで app/package.json と compose.yaml のタグが一致している", () => {
    const version = readPlaywrightVersion(repoRoot);
    const compose = readFileSync(path.join(repoRoot, "compose.yaml"), "utf8");
    expect(compose).toContain(`mcr.microsoft.com/playwright:v${version}-`);
  });
});
