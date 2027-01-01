#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
repo_root=$(pwd -P)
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
assert_run_node_dir() {
  local output=$1
  grep -Fq -- "--env=HOME=$repo_root/.cache " <<<"$output"
  grep -Fq -- "--volume=$repo_root:$repo_root " <<<"$output"
  grep -Fq -- "--workdir=$repo_root " <<<"$output"
}
run_node=$(make --no-print-directory -n docs)
grep -Fq -- "--env=pnpm_config_store_dir=$GLATASKS_PNPM_STORE " <<<"$run_node"
grep -Fq -- "--volume=$GLATASKS_PNPM_STORE:$GLATASKS_PNPM_STORE " <<<"$run_node"
assert_run_node_dir "$run_node"
assert_run_node_dir "$(env -u PWD make --no-print-directory -n update)"
assert_run_node_dir "$(env PWD=/etc make --no-print-directory -n update)"
assert_run_node_dir "$(cd /etc && env PWD=/etc make -C "$repo_root" --no-print-directory -n update)"

check_services() {
  env UID="$1" GID="$2" COMPOSE_PROFILE=development DATA_DIR="$repo_root/.cache/test-data" \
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

check_make_compose_dir() {
  local compose_args=$1
  shift
  env "$@" COMPOSE_PROFILE=development DATA_DIR="$repo_root/.cache/test-data" \
    make --no-print-directory COMPOSE_PROFILE=development \
    --eval="print-compose-config:; @docker compose $compose_args --profile development config --format json" \
    print-compose-config |
    node --input-type=module -e '
      import assert from "node:assert/strict";
      import { readFileSync } from "node:fs";
      const root = process.argv[1];
      const { services } = JSON.parse(readFileSync(0, "utf8"));
      assert.ok(
        services.db.volumes.some(v => v.source === `${root}/db/my.cnf` && v.target === "/etc/mysql/conf.d/my.cnf"),
        "db my.cnf",
      );
      for (const name of ["app", "migrate-dev", "playwright"]) {
        const { environment, volumes, working_dir } = services[name];
        assert.equal(working_dir, root, `${name} working_dir`);
        assert.ok(volumes.some(v => v.source === root && v.target === root), `${name} workspace volume`);
        const expectedHome = name === "playwright" ? `${root}/.cache/playwright` : `${root}/.cache`;
        assert.equal(environment.HOME, expectedHome, `${name} HOME`);
      }
    ' "$repo_root"
}
for compose_args in "-f compose.yaml" "-f compose.yaml -f compose.ci.yaml -f compose.e2e.yaml"; do
  check_make_compose_dir "$compose_args" -u PWD
  check_make_compose_dir "$compose_args" PWD=/etc
done
