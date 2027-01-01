#!/usr/bin/env bash
set -euo pipefail
: "${DB_CREDENTIAL:?MakefileからDB_CREDENTIALを指定して実行してください}"

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(dirname "$script_dir")"
test_root="$(mktemp -d)"
source_container=""
restore_container=""

cleanup() {
    status=$?
    trap - EXIT
    for container in "$source_container" "$restore_container"; do
        if [[ -n "$container" ]]; then
            docker rm -f "$container" || status=1
        fi
    done
    rm -rf -- "$test_root" || status=1
    exit "$status"
}
trap cleanup EXIT

start_database() {
    docker run --detach --rm --init --network none \
        --tmpfs /var/lib/mysql:rw,size=512m \
        --env "MARIADB_ROOT_PASSWORD=$DB_CREDENTIAL" \
        --env MARIADB_DATABASE=glatasks \
        --env "MARIADB_USER=$DB_CREDENTIAL" \
        --env "MARIADB_PASSWORD=$DB_CREDENTIAL" \
        mariadb:lts
}

wait_for_database() {
    local container="$1"
    local attempt
    for ((attempt = 0; attempt < 60; attempt++)); do
        if docker exec "$container" healthcheck.sh --connect --innodb_initialized \
            >"$test_root/mariadb-wait.log" 2>&1; then
            return
        fi
        sleep 1
    done
    cat "$test_root/mariadb-wait.log" >&2
    docker logs "$container" >&2
    echo "隔離DBが起動しませんでした" >&2
    return 1
}

backup() {
    make -C "$repo_root" backup \
        "DATA_DIR=$data_dir" "BACKUP_DB_CONTAINER=$source_container" \
        DB_APP_USER= DB_APP_PASSWORD= "DB_CREDENTIAL=$DB_CREDENTIAL" \
        BACKUP_KEEP=2 "$@"
}

restore_dump() {
    docker exec -i -e "MYSQL_PWD=$DB_CREDENTIAL" "$restore_container" \
        mariadb "-u$DB_CREDENTIAL" --default-character-set=utf8mb4 glatasks <"$1"
}

verify_restored() {
    local actual
    actual="$(docker exec -e "MYSQL_PWD=$DB_CREDENTIAL" "$restore_container" \
        mariadb "-u$DB_CREDENTIAL" --default-character-set=utf8mb4 \
        --batch --skip-column-names glatasks \
        -e 'SELECT u.user, l.title, t.text, HEX(a.data) FROM `user` AS u JOIN `list` AS l ON l.user_id = u.id JOIN `task` AS t ON t.list_id = l.id JOIN `attachment` AS a ON a.task_id = t.id')"
    [[ "$actual" == $'利用者\t買い物\t牛乳を買う\t00010200FF' ]]
}

echo "隔離したダンプ元DBと復元先DBを起動します"
source_container="$(start_database)"
restore_container="$(start_database)"
wait_for_database "$source_container"
wait_for_database "$restore_container"

for migration in "$repo_root"/drizzle/migrations/*.sql; do
    sed 's/--> statement-breakpoint/$$/g' "$migration" |
        docker exec -i -e "MYSQL_PWD=$DB_CREDENTIAL" "$source_container" \
            mariadb "-u$DB_CREDENTIAL" --default-character-set=utf8mb4 --delimiter='$$' glatasks
done

docker exec -i -e "MYSQL_PWD=$DB_CREDENTIAL" "$source_container" \
    mariadb "-u$DB_CREDENTIAL" --default-character-set=utf8mb4 glatasks <<'SQL'
INSERT INTO `user` (id, user, pass_hash, joined) VALUES (1, '利用者', 'dummy', UTC_TIMESTAMP());
INSERT INTO `list` (id, user_id, title, last_updated) VALUES (2, 1, '買い物', UTC_TIMESTAMP());
INSERT INTO `task` (id, list_id, text, created, updated) VALUES (3, 2, '牛乳を買う', UTC_TIMESTAMP(), UTC_TIMESTAMP());
INSERT INTO `attachment` (id, task_id, filename, mime_type, size, data, created) VALUES (4, 3, 'binary.bin', 'application/octet-stream', 5, X'00010200FF', UTC_TIMESTAMP());
SQL

data_dir="$test_root/data"
restore_dir="$test_root/restored"
mkdir -p -- "$data_dir" "$restore_dir"
printf '暗号鍵\000検証' >"$data_dir/.encrypt_key"
printf '署名鍵\377検証' >"$data_dir/.secret_key"
printf '[{"client_id":"test-client","client_id_issued_at":1,"redirect_uris":["https://example.invalid/callback"],"token_endpoint_auth_method":"none","grant_types":["authorization_code"],"response_types":["code"]}]\n' \
    >"$data_dir/.mcp_clients.json"

echo "実バックアップのSQLとファイルを空の復元先へ戻します"
backup
shopt -s nullglob
generations=("$data_dir"/backups/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]_[0-9][0-9][0-9][0-9][0-9][0-9])
[[ "${#generations[@]}" == 1 ]]
first_backup="${generations[0]}"
restore_dump "$first_backup/glatasks.sql"
verify_restored
for filename in .encrypt_key .secret_key .mcp_clients.json; do
    cp -p -- "$first_backup/$filename" "$restore_dir/$filename"
    cmp -- "$data_dir/$filename" "$restore_dir/$filename"
done

echo "復元エラーとデータ不一致を検出します"
printf 'INVALID STATEMENT;\n' >"$test_root/invalid.sql"
if restore_dump "$test_root/invalid.sql"; then
    echo "不正なSQLの取り込みが成功扱いになりました" >&2
    exit 1
fi
docker exec -e "MYSQL_PWD=$DB_CREDENTIAL" "$restore_container" \
    mariadb "-u$DB_CREDENTIAL" glatasks -e "UPDATE task SET text = '不一致' WHERE id = 3"
if verify_restored; then
    echo "復元後のデータ不一致を検出できませんでした" >&2
    exit 1
fi

echo "存在する保存対象の失敗時に完成世代を保持します"
mv -- "$data_dir/.mcp_clients.json" "$test_root/mcp-clients.json"
mkdir -- "$data_dir/.mcp_clients.json"
if backup; then
    echo "存在する保存対象のコピー失敗が成功扱いになりました" >&2
    exit 1
fi
[[ -f "$first_backup/glatasks.sql" ]]
[[ -f "$first_backup/.mcp_clients.json" ]]
incomplete=("$data_dir"/backups/.incomplete.*)
[[ "${#incomplete[@]}" == 0 ]]
rmdir -- "$data_dir/.mcp_clients.json"

echo "MCP未使用時と世代管理を検証します"
sleep 1
backup
generations=("$data_dir"/backups/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]_[0-9][0-9][0-9][0-9][0-9][0-9])
[[ "${#generations[@]}" == 2 ]]
[[ ! -e "${generations[1]}/.mcp_clients.json" ]]
mv -- "$test_root/mcp-clients.json" "$data_dir/.mcp_clients.json"
sleep 1
backup
generations=("$data_dir"/backups/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]_[0-9][0-9][0-9][0-9][0-9][0-9])
[[ "${#generations[@]}" == 2 ]]
[[ ! -e "$first_backup" ]]
[[ -f "${generations[1]}/.mcp_clients.json" ]]

echo "移行前の世代は、構成の控えと一緒に保存し、印を外すまで整理しません"
mkdir -- "$test_root/records"
echo 控え >"$test_root/records/commit"
pinned_dir="$test_root/pinned"
mkdir -- "$pinned_dir"
data_dir="$pinned_dir" BACKUP_RECORDS_DIR="$test_root/records" backup
pinned=("$pinned_dir"/backups/2*)
cmp -- "$test_root/records/commit" "${pinned[0]}/pre-migration/commit"
for _ in 1 2 3; do
    sleep 1
    data_dir="$pinned_dir" backup
done
[[ -s "${pinned[0]}/glatasks.sql" ]]
generations_left=("$pinned_dir"/backups/2*)
[[ "${#generations_left[@]}" == 3 ]]
rm -- "${pinned[0]}/.keep-unfinished"
sleep 1
data_dir="$pinned_dir" backup
[[ ! -e "${pinned[0]}" ]]

(
    echo "同じ秒に保存した2件のうち1件だけを確定します"
    concurrent="$test_root/concurrent"
    mkdir -p "$test_root/bin" "$concurrent"
    cp "$restore_dir/.secret_key" "$concurrent/"
    export PATH="$test_root/bin:$PATH"
    export stamp=20300101_000000
    cat >"$test_root/bin/date" <<'EOF'
#!/usr/bin/env bash
echo "$stamp"
EOF
    chmod +x "$test_root/bin/date"
    data_dir="$concurrent" backup SKIP_DB_DUMP=1 BACKUP_KEEP=1
    stamp=20300101_000001
    cat >"$test_root/bin/mv" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if flock -n "$DATA_DIR/backups" true; then exit 1; fi
exec /usr/bin/mv "$@"
EOF
    chmod +x "$test_root/bin/mv"
    data_dir="$concurrent" backup >"$test_root/first.log" 2>&1 &
    first=$!
    data_dir="$concurrent" backup >"$test_root/second.log" 2>&1 &
    second=$!
    successes=0
    if wait "$first"; then successes=$((successes + 1)); fi
    if wait "$second"; then successes=$((successes + 1)); fi
    cat "$test_root/first.log" "$test_root/second.log"
    [[ "$successes" == 1 ]]
    grep -q '同じ時刻' "$test_root/first.log" "$test_root/second.log"
    saved="$concurrent/backups/$stamp"
    [[ -z "$(find "$saved" -name '.incomplete.*')" ]]

    echo "省略後も最後のSQLと鍵を一緒に復元できます"
    stamp=20300101_000002
    data_dir="$concurrent" backup SKIP_DB_DUMP=1 BACKUP_KEEP=1
    [[ ! -e "$concurrent/backups/$stamp/glatasks.sql" ]]
    (
        stamp=20300101_000003
        mkdir "$test_root/empty"
        cat >"$test_root/empty/docker" <<'EOF'
#!/usr/bin/env bash
if [[ "$1" == inspect ]]; then echo true; fi
EOF
        chmod +x "$test_root/empty/docker"
        if PATH="$test_root/empty:$PATH" data_dir="$concurrent" backup BACKUP_KEEP=1; then exit 1; fi
        [[ ! -e "$concurrent/backups/$stamp" ]]
    )
    restore_dump "$saved/glatasks.sql"
    verify_restored
    cmp "$restore_dir/.secret_key" "$saved/.secret_key"
    stamp=20300101_000004
    data_dir="$concurrent" backup BACKUP_KEEP=1
    [[ ! -e "$saved" && -s "$concurrent/backups/$stamp/glatasks.sql" ]]
)

echo "ダンプ失敗で既存の完成世代を残します"
docker exec -e "MYSQL_PWD=$DB_CREDENTIAL" "$source_container" \
    mariadb -uroot -e 'DROP DATABASE glatasks'
if backup; then
    echo "ダンプ失敗が成功扱いになりました" >&2
    exit 1
fi
remaining=("$data_dir"/backups/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]_[0-9][0-9][0-9][0-9][0-9][0-9])
[[ "${#remaining[@]}" == 2 ]]
[[ "${remaining[*]}" == "${generations[*]}" ]]
incomplete=("$data_dir"/backups/.incomplete.*)
[[ "${#incomplete[@]}" == 0 ]]

echo "全バックアップ試験が成功しました"
