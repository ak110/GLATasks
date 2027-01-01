#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/corepack/bin:$PATH"
if [[ ${E2E_SKIP_INSTALL:-} != 1 ]]; then
  before=$(date -u -d yesterday +%Y-%m-%dT%H:%M:%SZ)
  npm install --global --prefix="$HOME/corepack" --before="$before" corepack
  corepack enable pnpm
  RAYON_NUM_THREADS=2 pnpm install --frozen-lockfile
fi
