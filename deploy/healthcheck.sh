#!/usr/bin/env bash
set -euo pipefail

for ((attempt = 1; attempt <= 30; attempt++)); do
    if [[ "$COMPOSE_PROFILES" == development* ]] &&
        curl --fail --silent --max-time 2 http://localhost:3000/healthcheck; then
        exit 0
    fi
    if app="$(docker compose ps -q app)" && [[ -n "$app" ]] &&
        docker exec "$app" node --input-type=module --eval="
            const response = await fetch('http://localhost:3000/healthcheck', {
                signal: AbortSignal.timeout(2000), redirect: 'error'
            });
            if (response.status !== 200 || (await response.json()).status !== 'ok') process.exit(1);
        "; then
        if [[ -n "${GLATASKS_IMAGE:-}" ]]; then
            expected_id="$(docker image inspect --format '{{.Id}}' "$GLATASKS_IMAGE")"
            actual="$(docker inspect --format '{{.Config.Image}} {{.Image}} {{.State.Running}}' "$app")"
            if [[ "$actual" != "$GLATASKS_IMAGE $expected_id true" ]]; then
                printf 'appの期待値: %s %s true\n実測値: %s\ndocker inspect %s で確認してください\n' "$GLATASKS_IMAGE" "$expected_id" "$actual" "$app" >&2
                exit 1
            fi
        fi
        echo "healthcheck: app $app が応答しました"
        exit 0
    fi
    if ((attempt < 30)); then
        echo "healthcheck: 応答待ちのため2秒後に再試行します（残り$((30 - attempt))回）" >&2
        sleep 2
    fi
done
echo "healthcheck: 30回試行してもappの/healthcheckが成功しませんでした。make psでappの稼働を、make logs-appで起動時のエラーを確認してください" >&2
exit 1
