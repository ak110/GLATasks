#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
store="$HOME/.cache/glatasks/pnpm-store"
if LC_ALL=C grep -niE 'store[-_]?dir|pnpm store prune' scripts/prepare-lane.mjs ||
  LC_ALL=C grep -niE 'store[-_]?dir|pnpm store prune' Makefile compose*.yaml | grep -vE '^(Makefile:[0-9]+:[[:space:]]+--env=pnpm_config_store_dir=|compose.common.yaml:[0-9]+:[[:space:]]+pnpm_config_store_dir: )'; then
  echo 'pnpmの保存先はpnpm-workspace.yamlで指定し、コンテナーには同じパスを渡してください。' >&2
  exit 1
fi
grep -Fqx 'storeDir: ${HOME}/.cache/glatasks/pnpm-store' pnpm-workspace.yaml
run_node=$(make --no-print-directory -n docs)
grep -Fq -- "--env=pnpm_config_store_dir=$store " <<<"$run_node"
grep -Fq -- "--volume=${store%/*}:${store%/*} " <<<"$run_node"
COMPOSE_PROFILE=development DATA_DIR="$PWD/.cache/test-data" docker compose -f compose.yaml --profile development config --format json |
  jq -e --arg store "$store" '
    [.services.app, .services["migrate-dev"], .services.playwright] |
    all(.environment.pnpm_config_store_dir == $store and
      any(.volumes[]; .source == .target and (.target + "/pnpm-store") == $store))
  '
