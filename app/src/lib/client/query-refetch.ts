import type { QueryClient, QueryKey } from "@tanstack/svelte-query";
import { queryKeys as appQueryKeys } from "#lib/client/query-options.ts";
import type { ActiveTasksCache } from "#lib/client/tasks/task-cache.ts";

const isFetchingWithoutData = ({
  state,
}: {
  state: { data: unknown; fetchStatus: string };
}) => state.data === undefined && state.fetchStatus === "fetching";

function includesActiveTasks(queryKeys?: readonly QueryKey[]): boolean {
  return (
    queryKeys === undefined ||
    queryKeys.some((key) => key[0] === appQueryKeys.activeTasks[0])
  );
}

export async function refetchLatest(
  client: QueryClient,
  queryKeys?: readonly QueryKey[],
): Promise<void> {
  if (queryKeys === undefined) {
    await client.cancelQueries({ predicate: isFetchingWithoutData });
    await client.invalidateQueries();
    return;
  }
  await Promise.all(
    queryKeys.map((queryKey) =>
      client.cancelQueries({ queryKey, predicate: isFetchingWithoutData }),
    ),
  );
  await Promise.all(
    queryKeys.map((queryKey) => client.invalidateQueries({ queryKey })),
  );
}

// pyfltr: allow-comment — 取得済みのデータを残したまま差分取得の起点だけを外して全件を取り直す。
// pyfltr: allow-comment — 進行中の差分取得が起点を戻さないよう、先に起点を外してから進行中の取得をキャンセルする。
export async function refetchFull(
  client: QueryClient,
  queryKeys?: readonly QueryKey[],
): Promise<void> {
  if (includesActiveTasks(queryKeys)) {
    const updatedAt = client.getQueryState(
      appQueryKeys.activeTasks,
    )?.dataUpdatedAt;
    client.setQueryData<ActiveTasksCache>(
      appQueryKeys.activeTasks,
      (old) => (old ? { ...old, serverTime: undefined } : old),
      { updatedAt },
    );
    await client.cancelQueries({
      queryKey: appQueryKeys.activeTasks,
      exact: true,
    });
  }
  await refetchLatest(client, queryKeys);
}
