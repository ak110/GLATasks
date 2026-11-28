import type { QueryClient, QueryKey } from "@tanstack/svelte-query";

const isFetchingWithoutData = ({
  state,
}: {
  state: { data: unknown; fetchStatus: string };
}) => state.data === undefined && state.fetchStatus === "fetching";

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
