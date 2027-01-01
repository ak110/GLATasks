#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
root="$(mktemp -d)"
work="$root/slot-test"
calls="$root/docker-calls"
pids=()
cleanup() {
  status=$?
  trap - EXIT
  touch "$root/release-1" "$root/release-2"
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait || true
  if ((status != 0)); then
    for log in "$root"/*.log "$calls"; do
      [[ -f "$log" ]] && { echo "--- $log" >&2; cat "$log" >&2; }
    done
  fi
  rm -rf -- "$root"
  exit "$status"
}
trap cleanup EXIT

fail() {
  echo "test-run-in-slot: $1" >&2
  exit 1
}
wait_for() {
  local description=$1 deadline=$((SECONDS + 120))
  shift
  until "$@"; do
    ((SECONDS < deadline)) || fail "120秒以内に成立しませんでした: $description"
    sleep 0.1
  done
}

unset MAKEFLAGS MFLAGS MAKEFILES GNUMAKEFLAGS MAKELEVEL CI
unset PYFLTR_EXECUTION_SLOTS PYFLTR_RESERVE_SHORT_SLOT E2E_GREP E2E_VERIFY
export PYFLTR_CACHE_DIR="$root/pyfltr" SLOT_TEST_ROOT="$root"
locks="$PYFLTR_CACHE_DIR/locks"

mkdir -p "$work/web/ssl" "$work/scripts" "$root/bin"
cp "$repo_root/Makefile" "$work/"
cp "$repo_root"/scripts/{check-e2e-prerequisites.sh,check-compose-project.sh,run_in_slot.py} "$work/scripts/"
printf 'COMPOSE_PROFILE=development\n' >"$work/.env"
touch "$work/web/ssl/server.crt" "$work/web/ssl/server.key" "$calls"
cat >"$root/bin/docker" <<'DOCKER'
#!/usr/bin/env bash
[[ "$1" == ps ]] && exit 0
held=$(find "$PYFLTR_CACHE_DIR/locks" -name 'execution*.owner.json' -size +0c 2>/dev/null | wc -l)
printf 'held=%s %s\n' "$held" "${*//$'\n'/ }" >>"$SLOT_TEST_ROOT/docker-calls"
if [[ "$*" == *" run --rm "* && -e "$SLOT_TEST_ROOT/block-run" ]]; then
  touch "$SLOT_TEST_ROOT/running"
  until [[ -e "$SLOT_TEST_ROOT/release-run" ]]; do sleep 0.1; done
fi
[[ "$*" == *" run --rm "* && -e "$SLOT_TEST_ROOT/fail-run" ]] && exit 1
exit 0
DOCKER
chmod +x "$root/bin/docker"
export PATH="$root/bin:$PATH"
cd "$work"

run_in_slot=(uvx --exclude-newer-package pyfltr2=false --from pyfltr2 python scripts/run_in_slot.py)
hold_slot() {
  "${run_in_slot[@]}" "holder-$1" bash -c \
    'touch "$1/ready-$2"; until [[ -e "$1/release-$2" ]]; do sleep 0.1; done' _ "$root" "$1" >"$root/holder-$1.log" 2>&1 &
  pids+=("$!")
  wait_for "枠$1の取得" test -e "$root/ready-$1"
}
start_e2e() {
  env --default-signal=INT setsid make test-e2e E2E_GREP=example >"$root/$1.log" 2>&1 &
  e2e_pid=$!
  pids+=("$e2e_pid")
}
no_requests() { [[ -z "$(find "$locks" -name 'execution.wait-*')" ]]; }

hold_slot 1
hold_slot 2

start_e2e interrupted
wait_for "待機の表示" grep -q "実行枠が空くのを待っています" "$root/interrupted.log"
[[ ! -s "$calls" ]] || fail "枠を待つ間にdockerを呼びました。"
kill -TERM "$e2e_pid"
if wait "$e2e_pid"; then fail "中断した実行が成功扱いになりました。"; fi
[[ ! -s "$calls" ]] || fail "中断した実行がdockerを呼びました。"
flock --nonblock .cache/test-e2e.lock true || fail "中断の後に作業ツリーのロックが残りました。"
no_requests || fail "中断の後に枠の要求が残りました。"

start_e2e orphaned
wait_for "待機の表示" grep -q "実行枠が空くのを待っています" "$root/orphaned.log"
kill -KILL "$e2e_pid"
wait "$e2e_pid" || true
wait_for "起動元の強制終了による待機の終了" flock --nonblock .cache/test-e2e.lock true
[[ ! -s "$calls" ]] || fail "起動元の強制終了の後にdockerを呼びました。"
no_requests || fail "起動元の強制終了の後に枠の要求が残りました。"

make test-e2e CI=true >"$root/ci.log" 2>&1 || fail "CI=trueの実行が失敗しました。"
grep -q ' run --rm ' "$calls" || fail "CI=trueの実行が枠を待たずに試験を起動しませんでした。"
: >"$calls"

start_e2e queued
wait_for "待機の表示" grep -q "実行枠が空くのを待っています" "$root/queued.log"
[[ ! -s "$calls" ]] || fail "枠を待つ間にdockerを呼びました。"
touch "$root/release-1"
wait "$e2e_pid" || fail "枠が空いた後の実行が失敗しました。"
grep -q ' up --detach ' "$calls" || fail "枠が空いた後にコンテナーを起動しませんでした。"
if grep -v '^held=2 ' "$calls"; then fail "枠を持たずにdockerを呼びました。"; fi
[[ "$(tail -n 1 "$calls")" == *" down --volumes "* ]] || fail "最後に資源を回収しませんでした。"

touch "$root/block-run"
for target in "TERM make" "TERM group" "INT group"; do
  read -r signal scope <<<"$target"
  rm -f "$root/running" "$root/release-run"
  start_e2e "running-$signal-$scope"
  wait_for "試験の起動" test -e "$root/running"
  if [[ "$scope" == group ]]; then
    kill "-$signal" -- "-$e2e_pid"
  else
    kill "-$signal" "$e2e_pid"
    touch "$root/release-run"
  fi
  if wait "$e2e_pid"; then fail "実行中に中断した実行が成功扱いになりました（$target）。"; fi
  [[ "$(tail -n 1 "$calls")" == "held=2 "*" down --volumes "* ]] ||
    fail "実行中の中断で、枠を持ったまま資源を回収しませんでした（$target）。"
  flock --nonblock .cache/test-e2e.lock true || fail "実行中の中断の後にロックが残りました（$target）。"
done
rm "$root/block-run"

# pyfltr: allow-comment — 残る1枠を外側が持つため、内側が祖先の枠を使わなければ待ち続ける。
timeout 120 "${run_in_slot[@]}" outer "${run_in_slot[@]}" inner true || fail "終了後に枠が空かないか、祖先の枠を使いませんでした。"

touch "$root/fail-run"
status=0
make test-e2e >"$root/failed.log" 2>&1 || status=$?
((status == 2)) || fail "失敗時の終了コードが2ではなく${status}でした。"
[[ -f .cache/test-e2e-failure.log ]] || fail "失敗時のログが残りませんでした。"

echo "test-run-in-slot: 成功"
