#!/usr/bin/env bash
# pyfltr: allow-comment — `docker compose up`は移行も実行するため、`make deploy`だけでなく`make start`もここを通し、移行の前に必ず退避する。
set -euo pipefail
# pyfltr: allow-comment — SSHの切断で出力先が閉じても、シグナルで終わらず、止めたサービスを戻す処理まで進むため。
trap '' PIPE

action="$1"
: "${COMPOSE_PROFILE:?make deployかmake startから実行してください}"

if [[ "$COMPOSE_PROFILE" == development ]]; then
    if [[ "$action" == deploy ]]; then
        make build
        docker compose down
    fi
    docker compose up -d
    exit
fi

exec 8<.
flock --nonblock 8 || {
    echo "deploy: イメージの自動更新か別の配備が終わるのを待っています" >&2
    flock 8
}

umask 077
mkdir -p .cache
record=.cache/deployed
work="$(mktemp -d .cache/deploy-work.XXXXXXXX)"
app=""
web=""

finish() {
    local status=$?
    trap - EXIT
    rm -rf -- "${work:?}"
    if [[ -n "$app$web" ]]; then
        resume || status=1
    fi
    exit "$status"
}
trap finish EXIT

resume() {
    local attempt
    echo "deploy: DBの移行の前に失敗しました。移行へは進まず、元のサービスを動かし直します" >&2 || true
    if [[ -n "$app" ]]; then
        docker start "$app" >/dev/null 2>&1 || true
    fi
    if [[ -n "$web" ]]; then
        docker unpause "$web" >/dev/null 2>&1 || true
    fi
    for ((attempt = 1; attempt <= 30; attempt++)); do
        if [[ -n "$web" ]]; then
            # pyfltr: allow-comment — appのIPアドレスが変わると、nginxは起動時に調べた古い宛先へ送り続けるため、読み直させる。
            docker exec "$web" nginx -s reload >/dev/null 2>&1 || true
            docker exec "$web" curl --insecure --fail --silent --max-time 2 --output /dev/null \
                https://localhost/healthcheck 2>/dev/null && break
        elif [[ "$(docker inspect --format '{{.State.Running}}' "$app")" == true ]]; then
            break
        fi
        sleep 2
    done
    if ((attempt > 30)); then
        echo "deploy: 元のサービスの応答を確認できませんでした。docker ps --all と docker logs ${app:-$web} で状態を確認してください" >&2
        return 1
    fi
    echo "deploy: 元のバージョンで動いています。DBは変わっていません。上のエラーを直してから再実行してください" >&2 || true
}

record_running() {
    local id created started containers commit service
    id="$(docker compose ps --all --quiet app)"
    if [[ -z "$id" ]]; then
        return
    fi
    read -r created started < <(docker inspect --format '{{.Created}} {{.State.StartedAt}}' "$id")
    # pyfltr: allow-comment — 移行に失敗した配備のappは、作られただけで一度も動いていない。
    if [[ "$started" == 0001-* ]]; then
        return
    fi
    containers="$(docker compose ps --all --quiet app web db | LC_ALL=C sort)"
    if [[ -f "$record/containers" && "$(<"$record/containers")" == "$containers" ]]; then
        return
    fi

    rm -rf -- "${work:?}/record"
    mkdir "$work/record"
    printf '%s\n' "$containers" >"$work/record/containers"
    for service in app web db; do
        id="$(docker compose ps --all --quiet "$service")"
        if [[ -n "$id" ]]; then
            printf '%s: %s %s\n' "$service" "$(docker inspect --format '{{.Config.Image}} {{.Image}}' "$id")" \
                "$(docker image inspect --format '{{join .RepoDigests " "}}' "$(docker inspect --format '{{.Image}}' "$id")")"
        fi
    done >"$work/record/images"
    # pyfltr: allow-comment — 作業ツリーは更新済みのことがあるため、appを作った時点のコミットを求める。reflogより前の日時では、gitは警告だけを出して別のコミットを返す。
    if commit="$(git rev-parse --verify "HEAD@{$created}" 2>"$work/reflog")" && [[ ! -s "$work/reflog" ]]; then
        printf '%s\n' "$commit" >"$work/record/commit"
        git archive "$commit" -- ':(glob)compose*.yaml' | tar -x -C "$work/record"
    else
        echo "不明（$created に作られたappのコミットをreflogから特定できません）" >"$work/record/commit"
    fi
    cp -p -- .env "$work/record/.env"
    if [[ -e compose.override.yaml ]]; then
        cp -p -- compose.override.yaml "$work/record/"
    fi
    cp -rp -- web/ssl "$work/record/ssl" ||
        echo "deploy: web/sslを控えられませんでした。復元では配備先のweb/sslを使ってください" >&2
    rm -rf -- "$record"
    mv -T -- "$work/record" "$record"
}

db_query() {
    docker compose exec -T db bash -s -- app mariadb glatasks --batch --skip-column-names -e "$1" <db/client.sh
}

pending=false
has_history=0
check_pending() {
    local initialized applied=0 latest
    # pyfltr: allow-comment — MariaDBのイメージの起動処理と同じ条件で、初期化済みかを判定する。
    initialized="$(docker compose run --rm --no-deps -T --entrypoint bash db \
        -c 'if [[ -d /var/lib/mysql/mysql ]]; then echo yes; else echo no; fi')"
    if [[ "$initialized" == no ]]; then
        return
    fi
    # pyfltr: allow-comment — 退避の前にDBのイメージと設定を変えないため、あるコンテナーを使う。
    docker compose up -d --no-recreate --wait db
    has_history="$(db_query "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'glatasks' AND table_name = '__drizzle_migrations'")"
    if [[ "$has_history" == 1 ]]; then
        applied="$(db_query 'SELECT COALESCE(MAX(created_at), 0) FROM __drizzle_migrations')"
    fi
    # pyfltr: allow-comment — Drizzleは、適用済みの最大の時刻より新しい移行だけを適用する。
    latest="$(docker compose run --rm --no-deps -T migrate node -p \
        'Math.max(...JSON.parse(fs.readFileSync("/app/drizzle/migrations/meta/_journal.json", "utf8")).entries.map((entry) => entry.when))')"
    if [[ ! "$applied" =~ ^[0-9]+$ || ! "$latest" =~ ^[0-9]+$ ]]; then
        echo "deploy: 未適用のDB移行の有無を判定できません（適用済み: $applied、イメージ: $latest）" >&2
        exit 1
    fi
    if ((latest > applied)); then
        pending=true
    fi
}

back_up_before_migration() {
    local migrate
    echo "deploy: 未適用のDB移行があるため、書き込みを止めて退避します"
    web="$(docker compose ps --quiet web)"
    app="$(docker compose ps --quiet app)"
    migrate="$(docker compose ps --quiet migrate)"
    # pyfltr: allow-comment — webを止めて起動し直すと、更新後の作業ツリーの設定を読んで起動に失敗しうるため、一時停止にする。
    if [[ -n "$web" && "$(docker inspect --format '{{.State.Paused}}' "$web")" != true ]]; then
        docker pause "$web"
    fi
    if [[ -n "$app$migrate" ]]; then
        docker stop ${app:+"$app"} ${migrate:+"$migrate"}
    fi

    mkdir "$work/pre-migration"
    if [[ -d "$record" ]]; then
        cp -rp -- "$record/." "$work/pre-migration/"
    else
        echo "deploy: 更新前に動いていた構成を特定できないため、DBと現在の.envだけを退避します" >&2
        cp -p -- .env "$work/pre-migration/.env"
    fi
    if [[ "$has_history" == 1 ]]; then
        db_query 'SELECT id, hash, created_at FROM __drizzle_migrations ORDER BY created_at' >"$work/pre-migration/migrations.tsv"
    fi
    BACKUP_RECORDS_DIR="$work/pre-migration" make backup SKIP_DB_DUMP= BACKUP_DB_CONTAINER=
    app=""
    web=""
}

record_running
if [[ "$action" == deploy ]]; then
    make build
fi
check_pending
if [[ "$pending" == true ]]; then
    back_up_before_migration
fi
if [[ "$action" == deploy || "$pending" == true ]]; then
    docker compose down
fi
docker compose up -d
record_running
if [[ "$pending" == true ]]; then
    make healthcheck
    # pyfltr: allow-comment — 失敗した回の世代も、途中まで移行したDBより前のデータを持ちうるため、次の移行の成功まで残す。
    rm -f -- "$DATA_DIR"/backups/*/.keep
    for mark in "$DATA_DIR"/backups/*/.keep-unfinished; do
        mv -- "$mark" "${mark%-unfinished}"
    done
fi
