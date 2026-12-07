#!/usr/bin/env bash
# pyfltr: allow-comment — 証明書が無いままcomposeを起動すると、Dockerがweb/sslをroot所有の空のディレクトリとして作り、後のkeygen.shも書き込めなくなる。
set -euo pipefail

project=$1
worktree=$2
guide='docs/development/development.md の「worktreeで画面操作テストを動かす」'
fail() {
  printf 'test-e2e: %s\n次の操作: %s\n' "$1" "$2" >&2
  exit 2
}

missing=()
for file in web/ssl/server.crt web/ssl/server.key; do
  [[ -f "$file" ]] || missing+=("$file")
done
if ((${#missing[@]} > 0)); then
  if [[ -d web/ssl && ! -w web/ssl ]]; then
    fail "自己署名証明書 ${missing[*]} がなく、web/ssl は書き込めないディレクトリです（所有者: $(stat -c %U web/ssl)）。証明書の無い状態でDockerが作ったディレクトリと考えられます。" \
      "web/ssl を削除してから（空なら rmdir web/ssl、ファイルが残っていれば所有者の権限で削除）、cp web/openssl.cnf-example web/openssl.cnf と bash web/keygen.sh で証明書を作り、再実行してください。"
  fi
  fail "自己署名証明書 ${missing[*]} がありません。証明書が無いとnginx（web）が起動せず、画面操作テストが失敗します。" \
    "cp web/openssl.cnf-example web/openssl.cnf と bash web/keygen.sh で証明書を作ってから再実行してください。worktreeでの準備は ${guide}を参照してください。"
fi

# pyfltr: allow-comment — プロジェクト名はディレクトリ名から決まり、開始時のdown --volumesが同名の別の作業ツリーの資源を消す。
used_by=$(docker ps --all --filter "label=com.docker.compose.project=$project" \
  --format '{{.Label "com.docker.compose.project.working_dir"}}' | sort -u)
while IFS= read -r dir; do
  [[ -z "$dir" || "$dir" == "$worktree" ]] && continue
  fail "Composeプロジェクト $project のコンテナーを別の作業ツリー $dir が使っています。続けると、開始時の down --volumes がその作業ツリーの試験用の資源を消します。" \
    "他の作業ツリーと重ならないディレクトリ名の作業ツリーで実行してください。$dir の試験が終わっていてコンテナーだけが残っている場合は、docker rm -f \$(docker ps -aq --filter label=com.docker.compose.project=$project) で削除してから再実行してください。"
done <<<"$used_by"
