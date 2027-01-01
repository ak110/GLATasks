#!/usr/bin/env bash
# pyfltr: allow-comment — プロジェクト名はディレクトリ名から決まり、開始時のdown --volumesが同名の別の作業ツリーの資源を消す。
set -euo pipefail

project=$1
worktree=$2
used_by=$(docker ps --all --filter "label=com.docker.compose.project=$project" \
  --format '{{.Label "com.docker.compose.project.working_dir"}}' | sort -u)
while IFS= read -r dir; do
  [[ -z "$dir" || "$dir" == "$worktree" ]] && continue
  printf '%s\n次の操作: %s\n' "Composeプロジェクト $project のコンテナーを別の作業ツリー $dir が使っています。続けると、開始時の down --volumes がその作業ツリーの試験用の資源を消します。" \
    "他の作業ツリーと重ならないディレクトリ名の作業ツリーで実行してください。$dir の試験が終わっていてコンテナーだけが残っている場合は、docker rm -f \$(docker ps -aq --filter label=com.docker.compose.project=$project) で削除してから再実行してください。" >&2
  exit 2
done <<<"$used_by"
