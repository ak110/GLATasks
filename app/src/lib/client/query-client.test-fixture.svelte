<script lang="ts">
    import { createQuery, setQueryClientContext } from "@tanstack/svelte-query";
    import { queryClient } from "./query-client.ts";

    const { queryFn }: { queryFn: () => Promise<string> } = $props();
    let shown = $state(false);
    setQueryClientContext(queryClient);
    // svelte-ignore state_referenced_locally
    const options = { queryKey: ["late-read"], queryFn, retry: false };
    const query = createQuery(() => options);
</script>

<p>{query.data ?? "データなし"}</p>
<button onclick={() => (shown = true)}>状態を表示</button>
{#if shown}
    <p role="status">
        {query.isLoading ? "読み込み中" : query.isError ? "失敗" : "取得済み"}
    </p>
{/if}
