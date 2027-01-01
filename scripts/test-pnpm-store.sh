#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
if LC_ALL=C grep -inE 'store[-_]?dir|pnpm store prune' scripts/prepare-lane.mjs pnpm-workspace.yaml ||
  [[ $(LC_ALL=C grep -iohE 'store[-_]?dir|pnpm store prune' compose*.yaml | wc -l) -ne 1 ]] ||
  [[ $(LC_ALL=C grep -ioE 'store[-_]?dir|pnpm store prune' Makefile | wc -l) -ne 1 ]]; then
  echo 'pnpmの保存先はホストの設定を使い、コンテナーにも同じパスを渡してください。' >&2
  exit 1
fi

if command -v pnpm >/dev/null; then
  host_store=$(pnpm store path)
  export GLATASKS_PNPM_STORE="${host_store%/*}"
fi
run_node=$(make --no-print-directory -n docs)
grep -Fq -- "--env=pnpm_config_store_dir=$GLATASKS_PNPM_STORE " <<<"$run_node"
grep -Fq -- "--volume=$GLATASKS_PNPM_STORE:$GLATASKS_PNPM_STORE " <<<"$run_node"
check_services() {
  env UID="$1" GID="$2" COMPOSE_PROFILE=development DATA_DIR="$PWD/.cache/test-data" \
    docker compose -f compose.yaml -f compose.ci.yaml -f compose.e2e.yaml --profile development config --format json |
    node --input-type=module -e '
      import assert from "node:assert/strict";
      import { readFileSync } from "node:fs";
      const { services } = JSON.parse(readFileSync(0, "utf8"));
      const store = process.env.GLATASKS_PNPM_STORE;
      for (const name of ["app", "migrate-dev", "playwright"]) {
        const { environment, volumes, user } = services[name];
        assert.equal(user, process.argv[1], name);
        assert.equal(environment.pnpm_config_store_dir, store, name);
        assert.ok(volumes.some(v => v.source === store && v.target === store), name);
      }
    ' "$3"
}
check_services "" "" "$(id -u):$(id -g)"
check_services 12345 23456 12345:23456
check_services "" 23456 "$(id -u):23456"
