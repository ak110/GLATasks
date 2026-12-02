#!/usr/bin/env bash
set +x
set -euo pipefail

: "${DATA_DIR:?DATA_DIRを指定してください}"
: "${BACKUP_KEEP:?BACKUP_KEEPを指定してください}"

if [[ ! "$BACKUP_KEEP" =~ ^[0-9]+$ ]]; then
    echo "BACKUP_KEEPには0以上の整数を指定してください: $BACKUP_KEEP" >&2
    exit 1
fi
keep=$((10#$BACKUP_KEEP))

backup_root="$DATA_DIR/backups"
mkdir -p -- "$backup_root"
staging="$(mktemp -d "$backup_root/.incomplete.XXXXXXXX")"
cleanup() {
    if [[ -n "$staging" ]]; then
        rm -rf -- "$staging"
    fi
}
trap cleanup EXIT

if [[ "${SKIP_DB_DUMP:-}" == 1 ]]; then
    echo "SKIP_DB_DUMP=1: DBダンプをスキップします"
else
    db_container="${BACKUP_DB_CONTAINER:-}"
    if [[ -z "$db_container" ]]; then
        db_container="$(docker compose ps -q db)"
    fi
    if [[ -z "$db_container" ]] ||
        [[ "$(docker inspect --format '{{.State.Running}}' "$db_container")" != true ]]; then
        echo "DBコンテナが起動していません。make startで起動してから再実行してください。別のコンテナから取得する場合はBACKUP_DB_CONTAINERを、DBダンプを省く場合はSKIP_DB_DUMP=1を指定してください" >&2
        exit 1
    fi
    db_exec=(docker exec -i)
    if [[ -n "${BACKUP_DB_CONTAINER:-}" && -n "${DB_APP_USER:-}${DB_APP_PASSWORD:-}${DB_CREDENTIAL:-}" ]]; then
        if [[ -n "${DB_APP_USER:-}${DB_APP_PASSWORD:-}" ]]; then
            export MARIADB_USER="${DB_APP_USER:-}"
            export MARIADB_PASSWORD="${DB_APP_PASSWORD:-}"
        else
            export MARIADB_USER="$DB_CREDENTIAL" MARIADB_PASSWORD="$DB_CREDENTIAL"
        fi
        : "${MARIADB_USER:?指定したDBコンテナー用のDB_APP_USERを環境変数に設定してください}"
        : "${MARIADB_PASSWORD:?指定したDBコンテナー用のDB_APP_PASSWORDを環境変数に設定してください}"
        db_exec+=(--env MARIADB_USER --env MARIADB_PASSWORD)
    fi
    "${db_exec[@]}" "$db_container" bash -s -- app \
        mariadb-dump --single-transaction --routines --triggers glatasks \
        < "$(dirname -- "${BASH_SOURCE[0]}")/client.sh" \
        > "$staging/glatasks.sql"
    echo "DBダンプが完了しました"
fi

for filename in .encrypt_key .secret_key .mcp_clients.json; do
    source_path="$DATA_DIR/$filename"
    if [[ -e "$source_path" || -L "$source_path" ]]; then
        cp -p -- "$source_path" "$staging/$filename"
    fi
done

generation="$(date +%Y%m%d_%H%M%S)"
destination="$backup_root/$generation"
if [[ -e "$destination" || -L "$destination" ]]; then
    echo "同じ時刻のバックアップが既に存在します: $destination。1秒以上待ってから再実行してください" >&2
    exit 1
fi
mv -- "$staging" "$destination"
staging=""
echo "バックアップが完了しました: $destination"

shopt -s nullglob
generations=("$backup_root"/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]_[0-9][0-9][0-9][0-9][0-9][0-9])
remove_count=$((${#generations[@]} - keep))
for ((index = 0; index < remove_count; index++)); do
    rm -r -- "${generations[index]}"
done
echo "古いバックアップを削除しました（保持: $BACKUP_KEEP 世代）"
