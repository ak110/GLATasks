#!/usr/bin/env bash
set +x
set -euo pipefail

case "$1" in
    app)
        user="${MARIADB_USER:?DB_APP_USERを設定してください}"
        password="${MARIADB_PASSWORD:?DB_APP_PASSWORDを設定してください}"
        ;;
    root)
        user=root
        password="${MARIADB_ROOT_PASSWORD:?DB_ROOT_PASSWORDを設定してください}"
        ;;
    *)
        echo '接続するアカウントは app または root を指定してください。' >&2
        exit 2
        ;;
esac
shift

write_client_options() {
    local option_user="${user//\\/\\\\}" option_password="${password//\\/\\\\}"
    option_user="${option_user//\"/\\\"}"
    option_password="${option_password//\"/\\\"}"
    printf '[client]\nuser="%s"\npassword="%s"\n' "$option_user" "$option_password"
}

if [[ "$user$password" == *$'\n'* || "$user$password" == *$'\r'* ]]; then
    echo 'DBのユーザー名とパスワードに改行は使えません。' >&2
    exit 2
fi

umask 077
options=$(mktemp /dev/shm/glatasks-client.XXXXXXXX)
trap 'rm -f -- "$options"' EXIT
write_client_options > "$options"
export MYSQL_HISTFILE=/dev/null
command="$1"
shift
"$command" --defaults-extra-file="$options" "$@"
