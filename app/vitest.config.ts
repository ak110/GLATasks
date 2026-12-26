import { availableParallelism } from "node:os";
import * as path from "node:path";
import { svelte, vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import { svelteTesting } from "@testing-library/svelte/vite";
import { defineConfig } from "vitest/config";

const libAlias = {
  "#lib": path.resolve(import.meta.dirname, "src/lib"),
};
const globCompatibility = "src/glob-compatibility.test.ts";

export default defineConfig({
  test: {
    // pyfltr: allow-comment — 手元のホストでは他の作業も並んで動くため、CPUを占有しないよう4つまでにする。CIと論理CPUが4つ以下の環境はVitestの既定に任せる。
    maxWorkers: !process.env.CI && availableParallelism() > 4 ? 4 : undefined,
    projects: [
      {
        resolve: { alias: libAlias },
        test: {
          name: "node",
          root: import.meta.dirname,
          environment: "node",
          // pyfltr: allow-comment — 既定の5秒は、ホストの負荷が高い時に、パスワードのハッシュや操作列の全件検査が超えて失敗する。
          testTimeout: 30_000,
          globals: true,
          include: ["src/**/*.test.{js,ts}", "scripts/**/*.test.ts"],
          exclude: [
            globCompatibility,
            "**/node_modules/**",
            "tests/**",
            "**/.{cache,build,svelte-kit}/**",
            "src/**/*.svelte.test.{js,ts}",
            "src/**/*.dom.test.{js,ts}",
          ],
        },
      },
      {
        test: {
          name: "glob-compatibility",
          root: import.meta.dirname,
          environment: "node",
          testTimeout: 30_000,
          include: [globCompatibility],
        },
      },
      {
        plugins: [
          svelte({ configFile: false, preprocess: vitePreprocess() }),
          svelteTesting(),
        ],
        resolve: {
          alias: {
            ...libAlias,
            $app: path.resolve(import.meta.dirname, "src/test-stubs/app"),
          },
        },
        test: {
          name: "dom",
          root: import.meta.dirname,
          environment: "happy-dom",
          // pyfltr: allow-comment — 既定の5秒は、ホストの負荷が高い時に、多くの部品を描画する試験が超えて失敗する。
          testTimeout: 30_000,
          globals: true,
          include: [
            "src/**/*.svelte.test.{js,ts}",
            "src/**/*.dom.test.{js,ts}",
          ],
          exclude: [
            "**/node_modules/**",
            "tests/**",
            "**/.{cache,build,svelte-kit}/**",
          ],
          setupFiles: ["src/test-setup.ts"],
        },
      },
    ],
  },
});
