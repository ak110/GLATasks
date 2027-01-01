#!/usr/bin/env bash
# pyfltr: allow-comment — 証明書が無いままcomposeを起動すると、Dockerがweb/sslをroot所有の空のディレクトリとして作り、後のkeygen.shも書き込めなくなる。
set -euo pipefail

guide='docs/development/development.md の「worktreeで試験と依存更新を動かす」'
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
