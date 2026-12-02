import { spawnSync } from "node:child_process";
import path from "node:path";

const cwd = process.argv[2];
if (!cwd) {
    console.error("使い方: node scripts/prepare-lane.mjs <worktree>");
    process.exit(2);
}

const cache = path.resolve(cwd, ".cache/lane-prepare");
const env = {
    ...process.env,
    COREPACK_HOME: path.join(cache, "corepack"),
    COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
    COREPACK_ENABLE_PROJECT_SPEC: "1",
    pnpm_config_store_dir: path.join(cache, "store"),
    pnpm_config_cache_dir: path.join(cache, "cache"),
    pnpm_config_state_dir: path.join(cache, "state"),
    // ソースを参照するリンクは準備出力の回収範囲に入れない。  // pyfltr: allow-comment
    pnpm_config_hoist_workspace_packages: "false",
};

for (const args of [
    ["pnpm", "install", "--frozen-lockfile"],
    ["pnpm", "--dir", "app", "exec", "svelte-kit", "sync"],
]) {
    const result = spawnSync("corepack", args, {
        cwd,
        env,
        stdio: "inherit",
        // WindowsのCorepackは.cmdのため、固定の引数だけをシェルへ渡す。  // pyfltr: allow-comment
        shell: process.platform === "win32",
    });
    if (result.error) {
        console.error(result.error.message);
    }
    if (result.status !== 0) {
        process.exit(result.status ?? 1);
    }
}
